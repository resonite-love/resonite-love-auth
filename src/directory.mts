import {Router} from 'express';
import type {Request, Response, NextFunction, RequestHandler} from 'express';
import type {PrismaClient, Prisma, User} from '@prisma/client';
import {createHash, randomBytes} from 'node:crypto';
import {canonicalUser, LEGACY_ORIGIN, MISSKEY_ORIGINS} from './identity.mjs';

const keyFields = {id: true, name: true, prefix: true, scopes: true, createdById: true,
  createdAt: true, expiresAt: true, revokedAt: true, lastUsedAt: true} as const;
const userFields = {id: true, createdAt: true, displayName: true, registrationPending: true,
  resoniteUserId: true, resoniteUsername: true, discordId: true, misskeyId: true,
  avatar: {select: {dataUrl: true}}, aliases: {select: {id: true}},
  misskeyAccounts: {select: {origin: true, externalUserId: true, username: true}}} as const;
type DirectoryUser = Prisma.UserGetPayload<{select: typeof userFields}>;
type Subject = {type: 'kokoauth' | 'resonite' | 'discord' | 'misskey'; id: string; origin?: string};
type DirectoryRequest = Request & {administrator?: User};
const configuredAdmins = () => (process.env.AUTH_ADMIN_USER_IDS ?? '').split(/[\s,]+/).filter(Boolean);

export async function isAdministrator(prisma: PrismaClient, user: User | null, ids = configuredAdmins()) {
  if (!user || user.registrationPending) return false;
  const allowed = ids.map(id => id.replace(/^koko_/, ''));
  if (allowed.includes(user.id)) return true;
  return !!await prisma.userAlias.findFirst({where: {id: {in: allowed}, userId: user.id}, select: {id: true}});
}
class InputError extends Error {}
function object(value: unknown, allowed: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) throw new InputError('Invalid fields');
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, empty = false) {
  if (typeof value !== 'string') throw new InputError('Invalid text');
  const result = value.trim();
  if ((!empty && !result) || [...result].length > max || /[\p{Cc}\p{Cf}]/u.test(result)) throw new InputError('Invalid text');
  return result;
}
function subjects(value: unknown): Subject[] {
  const body = object(value, ['subjects']);
  if (!Array.isArray(body.subjects) || body.subjects.length < 1 || body.subjects.length > 50) throw new InputError('Use 1 to 50 identifiers');
  return body.subjects.map(value => {
    const item = object(value, ['type', 'id', 'origin']);
    if (!['kokoauth', 'resonite', 'discord', 'misskey'].includes(item.type as string)) throw new InputError('Invalid identifier type');
    let id = text(item.id, 128);
    if (item.type === 'kokoauth') id = id.replace(/^koko_/, '');
    if (!id) throw new InputError('Missing identifier');
    if (item.type === 'misskey') {
      if (!(MISSKEY_ORIGINS as readonly unknown[]).includes(item.origin)) throw new InputError('Misskey origin is required');
    } else if (item.origin !== undefined) throw new InputError('Origin is only used for Misskey');
    return {type: item.type as Subject['type'], id, ...(typeof item.origin === 'string' ? {origin: item.origin} : {})};
  });
}
function adminUser(user: DirectoryUser) {
  const {avatar, aliases, ...rest} = user;
  return {...rest, avatarDataUrl: avatar?.dataUrl ?? null, aliases: aliases.map(alias => alias.id)};
}
function directorySearch(query: string): Prisma.UserWhereInput {
  const handle = /^@?([^@\s]+)@([^@\s]+)$/.exec(query);
  if (handle) {
    const origin = MISSKEY_ORIGINS.find(value => new URL(value).host === handle[2].toLowerCase());
    if (!origin) return {id: {in: []}};
    const identifier = {equals: handle[1], mode: 'insensitive' as const};
    return {OR: [
      {misskeyAccounts: {some: {origin, OR: [{username: identifier}, {externalUserId: identifier}]}}},
      ...(origin === LEGACY_ORIGIN ? [{misskeyId: identifier}] : []),
    ]};
  }
  const term = query.replace(/^@/, '').replace(/^koko_/i, '');
  if (!term) return {id: {in: []}};
  const fragment = {contains: term.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const};
  return {OR: [
    {id: fragment}, {displayName: fragment}, {resoniteUserId: fragment},
    {resoniteUsername: fragment}, {discordId: fragment}, {misskeyId: fragment},
    {aliases: {some: {id: fragment}}},
    {misskeyAccounts: {some: {OR: [{externalUserId: fragment}, {username: fragment}]}}},
  ]};
}
function asyncRoute(handler: (req: DirectoryRequest, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res, next: NextFunction) => {void handler(req, res).catch(next);};
}

export function createDirectoryRouter(options: {prisma: PrismaClient; origin: string;
  getSession: (req: Request) => Promise<User | null>; adminIds?: string[]}) {
  const {prisma} = options;
  const router = Router();
  router.use(['/admin', '/profiles'], (_req, res, next) => {res.set('Cache-Control', 'private, no-store'); next();});
  const requireAdmin: RequestHandler = (req, res, next) => {
    void (async () => {
      const user = await options.getSession(req);
      if (!user) {res.status(401).json({message: 'ログインしてください。'}); return;}
      if (!await isAdministrator(prisma, user, options.adminIds)) {res.status(403).json({message: '管理権限が必要です。'}); return;}
      (req as DirectoryRequest).administrator = user;
      next();
    })().catch(next);
  };
  const requireOrigin: RequestHandler = (req, res, next) => {
    if (req.headers.origin !== new URL(options.origin).origin) {res.status(403).json({message: 'Invalid origin'}); return;}
    next();
  };
  router.get('/admin/me', asyncRoute(async (req, res) => {
    const user = await options.getSession(req);
    if (!user) return res.status(401).json({message: 'ログインしてください。'});
    return res.json({isAdmin: await isAdministrator(prisma, user, options.adminIds)});
  }));
  router.get('/admin/users', requireAdmin, asyncRoute(async (req, res) => {
    const q = text(req.query.q ?? '', 256, true);
    const conditions: Prisma.UserWhereInput[] = [];
    if (q) conditions.push(directorySearch(q));
    if (req.query.cursor !== undefined) {
      const cursor = text(req.query.cursor, 128);
      if (!/^[0-9a-f-]{36}$/i.test(cursor)) throw new InputError('Invalid cursor');
      const previous = await prisma.user.findUnique({where: {id: cursor}, select: {id: true, createdAt: true}});
      if (!previous) throw new InputError('Invalid cursor');
      conditions.push({OR: [{createdAt: {lt: previous.createdAt}}, {createdAt: previous.createdAt, id: {lt: previous.id}}]});
    }
    const users = await prisma.user.findMany({where: {AND: conditions}, orderBy: [{createdAt: 'desc'}, {id: 'desc'}], take: 21, select: userFields});
    return res.json({users: users.slice(0, 20).map(adminUser), nextCursor: users.length > 20 ? users[19].id : null});
  }));
  router.get('/admin/users/:id', requireAdmin, asyncRoute(async (req, res) => {
    const owner = await canonicalUser(prisma, req.params.id.replace(/^koko_/, ''));
    const user = owner ? await prisma.user.findUnique({where: {id: owner.id}, select: userFields}) : null;
    if (!user) return res.status(404).json({message: 'ユーザーが見つかりません。'});
    return res.json(adminUser(user));
  }));
  router.get('/admin/service-keys', requireAdmin, asyncRoute(async (_req, res) =>
    res.json(await prisma.serviceApiKey.findMany({select: keyFields, orderBy: {createdAt: 'desc'}}))));
  router.post('/admin/service-keys', requireAdmin, requireOrigin, asyncRoute(async (req, res) => {
    const body = object(req.body, ['name', 'expiresAt']);
    const name = text(body.name, 80);
    const expiresAt = body.expiresAt == null ? null : new Date(text(body.expiresAt, 40));
    if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())) throw new InputError('Expiration must be in the future');
    const secret = 'kap_' + randomBytes(32).toString('base64url');
    const key = await prisma.$transaction(async tx => {
      const result = await tx.serviceApiKey.create({data: {name, expiresAt, tokenHash: createHash('sha256').update(secret).digest('hex'),
        prefix: secret.slice(0, 12), scopes: ['profile:read'], createdById: req.administrator!.id}, select: keyFields});
      await tx.log.create({data: {userId: req.administrator!.id, type: 'createServiceKey', data: {keyId: result.id}}});
      return result;
    });
    return res.status(201).json({...key, secret});
  }));
  router.delete('/admin/service-keys/:id', requireAdmin, requireOrigin, asyncRoute(async (req, res) => {
    const key = await prisma.$transaction(async tx => {
      const updated = await tx.serviceApiKey.updateMany({where: {id: req.params.id, revokedAt: null}, data: {revokedAt: new Date()}});
      if (updated.count) await tx.log.create({data: {userId: req.administrator!.id, type: 'revokeServiceKey', data: {keyId: req.params.id}}});
      return tx.serviceApiKey.findUnique({where: {id: req.params.id}, select: keyFields});
    });
    return key ? res.json(key) : res.status(404).json({message: 'キーが見つかりません。'});
  }));
  router.post('/profiles/lookup', asyncRoute(async (req, res) => {
    const token = /^Bearer (kap_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    const key = token ? await prisma.serviceApiKey.findUnique({where: {tokenHash: createHash('sha256').update(token).digest('hex')}}) : null;
    if (!key || key.revokedAt || (key.expiresAt && key.expiresAt <= new Date())) return res.status(401).json({message: 'Invalid profile key'});
    if (!key.scopes.includes('profile:read')) return res.status(403).json({message: 'Missing profile:read permission'});
    const requested = subjects(req.body);
    const ids = (type: Subject['type']) => requested.filter(item => item.type === type).map(item => item.id);
    const users = await prisma.user.findMany({where: {registrationPending: false, OR: [
      {id: {in: ids('kokoauth')}}, {aliases: {some: {id: {in: ids('kokoauth')}}}},
      {resoniteUserId: {in: ids('resonite')}}, {discordId: {in: ids('discord')}},
      {misskeyId: {in: requested.filter(item => item.type === 'misskey' && item.origin === LEGACY_ORIGIN).map(item => item.id)}},
      {misskeyAccounts: {some: {OR: requested.filter(item => item.type === 'misskey').map(item => ({origin: item.origin, externalUserId: item.id}))}}},
    ]}, select: userFields});
    const profiles = requested.map(subject => {
      const user = subject.type === 'kokoauth'
        ? users.find(user => user.aliases.some(alias => alias.id === subject.id)) ?? users.find(user => user.id === subject.id)
        : subject.type === 'resonite' ? users.find(user => user.resoniteUserId === subject.id)
          : subject.type === 'discord' ? users.find(user => user.discordId === subject.id)
            : users.find(user => user.misskeyAccounts.some(account => account.origin === subject.origin && account.externalUserId === subject.id))
              ?? (subject.origin === LEGACY_ORIGIN ? users.find(user => user.misskeyId === subject.id) : undefined);
      return user ? {displayName: user.displayName ?? user.resoniteUsername, avatarDataUrl: user.avatar?.dataUrl ?? null} : null;
    });
    await prisma.serviceApiKey.updateMany({where: {id: key.id, revokedAt: null}, data: {lastUsedAt: new Date()}});
    return res.json({profiles});
  }));
  router.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error instanceof InputError ? 400 : 500).json({message: error instanceof InputError ? error.message : '処理できませんでした。'});
  });
  return router;
}
