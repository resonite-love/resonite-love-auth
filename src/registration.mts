import {randomBytes} from 'node:crypto';
import type {Request, Response, RequestHandler} from 'express';
import type {PrismaClient, User} from '@prisma/client';
import {canonicalUser, findIdentityUser, LEGACY_ORIGIN, type BankIdentity, type Identity} from './identity.mjs';
import {moveUserAvatar} from './avatar.mjs';

export type UserRequest = Request & {user?: User};
export class RegistrationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function authenticationError(res: Response, error: unknown) {
  if (error instanceof RegistrationError) return res.status(error.status).json({success: false, message: error.message});
  if (error instanceof Error && error.message === 'BANK_ACCOUNT_CONFLICT') {
    return res.status(409).json({success: false, message: '連携先の情報を自動で統合できません。運営に確認してください。'});
  }
  if (error instanceof Error && error.message === 'IDENTITY_ALREADY_LINKED') {
    return res.status(409).json({success: false, message: '同じサービスの別アカウントが連携されているため、統合できません。元のアカウントは変更されていません。'});
  }
  return res.status(502).json({success: false, message: '認証または連携に失敗しました。もう一度お試しください。'});
}

export async function mergeRegistrationAccounts(prisma: PrismaClient, sourceId: string, targetId: string,
  reconcileBank: (identity: BankIdentity) => Promise<void>, verifiedIdentities: Identity[] = []) {
  if (sourceId === targetId) throw new RegistrationError(409, '最初にログインしたアカウントとは別の、既存アカウントで認証してください。');
  return prisma.$transaction(async tx => {
    const ids = [sourceId, targetId].sort();
    const known = await tx.misskeyAccount.findMany({where: {userId: {in: ids}}});
    const identityKeys = new Set([...known.map(account => account.origin + ':' + account.externalUserId),
      ...verifiedIdentities.map(identity => identity.origin + ':' + identity.userId)]);
    for (const key of [...identityKeys].sort()) {
      await tx.$queryRawUnsafe('SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended($1, 0))', key);
    }
    await tx.$queryRawUnsafe('SELECT id FROM "User" WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE', ids);
    await tx.$queryRawUnsafe('SELECT id FROM "MisskeyAccount" WHERE "userId" = ANY($1::text[]) ORDER BY id FOR UPDATE', ids);
    const source = await tx.user.findUnique({where: {id: sourceId}});
    const target = await tx.user.findUnique({where: {id: targetId}});
    if (!source?.registrationPending || !target || target.registrationPending) {
      throw new RegistrationError(409, '登録済みのKokoAuthアカウントでログインしてください。');
    }
    const fields = ['resoniteUserId', 'resoniteUsername', 'discordId', 'misskeyId'] as const;
    for (const field of fields) {
      if (source[field] && target[field] && source[field] !== target[field]) throw new Error('IDENTITY_ALREADY_LINKED');
    }
    const accounts = await tx.misskeyAccount.findMany({where: {userId: {in: ids}}});
    for (const identity of verifiedIdentities) {
      const owner = await findIdentityUser(tx, [identity]);
      if (owner && !ids.includes(owner.id)) throw new Error('IDENTITY_ALREADY_LINKED');
      if (accounts.some(account => account.origin === identity.origin && account.externalUserId !== identity.userId)) {
        throw new Error('IDENTITY_ALREADY_LINKED');
      }
    }
    const legacy = verifiedIdentities.find(identity => identity.origin === LEGACY_ORIGIN);
    if (legacy && [source.misskeyId, target.misskeyId].some(id => id && id !== legacy.userId)) throw new Error('IDENTITY_ALREADY_LINKED');
    for (const account of accounts) {
      if (accounts.some(other => other.origin === account.origin && other.externalUserId !== account.externalUserId)) {
        throw new Error('IDENTITY_ALREADY_LINKED');
      }
    }
    const aliases = await tx.userAlias.findMany({where: {userId: {in: ids}}});
    const resoniteUserId = target.resoniteUserId ?? source.resoniteUserId;
    await reconcileBank({id: target.id, authUserIds: [...new Set([...ids, ...aliases.map(alias => alias.id)])],
      resoniteUserId, displayName: target.displayName ?? source.displayName});
    await tx.user.update({where: {id: source.id}, data: {resoniteUserId: null, resoniteUsername: null, discordId: null, misskeyId: null}});
    await tx.misskeyAccount.updateMany({where: {userId: source.id}, data: {userId: target.id}});
    await tx.log.updateMany({where: {userId: source.id}, data: {userId: target.id}});
    await tx.userAlias.updateMany({where: {userId: source.id}, data: {userId: target.id}});
    await tx.userAlias.upsert({where: {id: source.id}, create: {id: source.id, userId: target.id}, update: {userId: target.id}});
    const values = Object.fromEntries(fields.map(field => [field, target[field] ?? source[field]]));
    const merged = await tx.user.update({where: {id: target.id},
      data: {...values, ...(legacy ? {misskeyId: legacy.userId} : {}), displayName: target.displayName ?? source.displayName, registrationPending: false}});
    for (const identity of verifiedIdentities) {
      await tx.misskeyAccount.upsert({where: {origin_externalUserId: {origin: identity.origin, externalUserId: identity.userId}},
        create: {origin: identity.origin, externalUserId: identity.userId, username: identity.username, userId: target.id},
        update: {userId: target.id, username: identity.username}});
    }
    await moveUserAvatar(tx, source.id, target.id);
    await tx.user.delete({where: {id: source.id}});
    await tx.log.create({data: {userId: target.id, type: 'linkExistingRegistration', data: {sourceId}}});
    return merged;
  }, {isolationLevel: 'Serializable', maxWait: 10000, timeout: 30000});
}

type Intent = {sourceId: string; expires: number; busy: boolean};
export class RegistrationFlow {
  private intents = new Map<string, Intent>();
  readonly cookie;
  constructor(private options: {prisma: PrismaClient; origin: string;
    getSession: (req: Request) => Promise<User | null>;
    reconcileBank: (identity: BankIdentity) => Promise<void>}) {
    this.cookie = {httpOnly: true, sameSite: 'lax' as const, secure: new URL(options.origin).protocol === 'https:', path: '/'};
  }
  context(req: Request): string | undefined {
    return typeof req.cookies?.registration_link === 'string' ? req.cookies.registration_link : undefined;
  }
  isLinking(req: Request, user: User) {
    const intent = this.intents.get(this.context(req) ?? '');
    return user.registrationPending && !!intent && intent.sourceId === user.id && intent.expires > Date.now();
  }
  async verify(req: Request, expected: string | undefined) {
    if (this.context(req) !== expected) throw new RegistrationError(403, '認証の途中で操作が変わりました。もう一度ログインしてください。');
    if (!expected) return;
    const intent = this.intents.get(expected);
    const session = await this.options.getSession(req);
    if (!intent || intent.expires <= Date.now() || !session?.registrationPending || session.id !== intent.sourceId) {
      throw new RegistrationError(409, '連携の確認が期限切れになりました。最初からやり直してください。');
    }
  }
  cancel(req: Request, res: Response) {
    const context = this.context(req);
    if (context) this.intents.delete(context);
    res.clearCookie('registration_link', this.cookie);
  }
  async finish(req: Request, res: Response, authenticated: User, identities: Identity[] = []) {
    const context = this.context(req);
    if (!context) return authenticated;
    await this.verify(req, context);
    const intent = this.intents.get(context)!;
    if (intent.busy) throw new RegistrationError(409, '連携を処理しています。少し待ってください。');
    intent.busy = true;
    try {
      const target = await canonicalUser(this.options.prisma, authenticated.id);
      if (!target) throw new RegistrationError(409, '既存アカウントが見つかりません。');
      const merged = await mergeRegistrationAccounts(this.options.prisma, intent.sourceId, target.id, this.options.reconcileBank, identities);
      this.cancel(req, res);
      return merged;
    } catch (error) { intent.busy = false; throw error; }
  }
  start: RequestHandler = async (request: UserRequest, res) => {
    const user = request.user!;
    if (!user.registrationPending) return res.status(409).json({success: false, message: '登録済みのアカウントです。'});
    if (request.headers.origin && request.headers.origin !== new URL(this.options.origin).origin) return res.sendStatus(403);
    for (const [key, intent] of this.intents) if (intent.expires <= Date.now()) this.intents.delete(key);
    if (this.intents.size >= 1000) return res.status(429).json({success: false, message: '時間を置いてやり直してください。'});
    this.cancel(request, res);
    const token = randomBytes(32).toString('base64url');
    this.intents.set(token, {sourceId: user.id, expires: Date.now() + 15 * 60000, busy: false});
    return res.cookie('registration_link', token, {...this.cookie, maxAge: 15 * 60000}).json({success: true});
  };
  complete: RequestHandler = async (request: UserRequest, res) => {
    if (request.headers.origin && request.headers.origin !== new URL(this.options.origin).origin) return res.sendStatus(403);
    try {
      await this.options.prisma.user.update({where: {id: request.user!.id}, data: {registrationPending: false}});
      this.cancel(request, res);
      return res.json({success: true});
    } catch (error) { return authenticationError(res, error); }
  };
}
