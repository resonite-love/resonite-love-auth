import {randomBytes, createHash} from 'node:crypto';
import {Router, Request, RequestHandler} from 'express';
import type {PrismaClient, User} from '@prisma/client';

export const MISSKEY_ORIGINS = ['https://misskey.resonite.love', 'https://misskey.grid-space.io'] as const;
export const LEGACY_ORIGIN = MISSKEY_ORIGINS[0];
type AuthRequest = Request & {user?: User};
type Attempt = {origin: string; verifier: string; userId?: string; expires: number};

export function createMisskeyRouter(options: {
  prisma: PrismaClient;
  clientId: string;
  redirectUri: string;
  checkToken: RequestHandler;
  generateLongToken: (user: User) => Promise<string>;
  fetch?: typeof fetch;
}) {
  const router = Router();
  const attempts = new Map<string, Attempt>();
  const request = options.fetch ?? fetch;
  const secure = options.clientId.startsWith('https:');
  const cookie = {httpOnly: true, secure, sameSite: 'lax' as const, path: '/'};
  const withAuth: RequestHandler = (req, res, next) => options.checkToken(req, res, next);

  router.get('/claimAuthLink', (req, res, next) => {
    if (req.query.mode === 'link') return withAuth(req, res, next);
    next();
  }, (req: AuthRequest, res) => {
    const origin = typeof req.query.origin === 'string' ? req.query.origin : LEGACY_ORIGIN;
    if (!(MISSKEY_ORIGINS as readonly string[]).includes(origin)) return res.status(400).json({success: false, message: 'Unsupported Misskey server'});
    for (const [state, attempt] of attempts) if (attempt.expires <= Date.now()) attempts.delete(state);
    if (attempts.size >= 1000) return res.status(429).json({success: false, message: 'Please try again later'});
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    attempts.set(state, {origin, verifier, userId: req.query.mode === 'link' ? req.user?.id : undefined, expires: Date.now() + 300_000});
    const url = new URL('/oauth/authorize', origin);
    url.search = new URLSearchParams({client_id: options.clientId, redirect_uri: options.redirectUri, response_type: 'code', scope: 'read:account', state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'}).toString();
    return res.cookie('misskey_oauth', state, {...cookie, maxAge: 300_000}).json({success: true, url: url.href});
  });

  const complete: RequestHandler = async (req: AuthRequest, res) => {
    const {code, state, iss} = req.body;
    const attempt = typeof state === 'string' ? attempts.get(state) : undefined;
    if (!attempt || attempt.expires <= Date.now() || req.cookies?.misskey_oauth !== state || iss !== attempt.origin || typeof code !== 'string' || !code) {
      return res.status(400).json({success: false, message: '認証をやり直してください。'});
    }
    attempts.delete(state);
    res.clearCookie('misskey_oauth', cookie);
    if ((attempt.userId ?? undefined) !== (req.path === '/link' ? req.user?.id : undefined)) {
      return res.status(403).json({success: false, message: 'Account changed during authorization'});
    }
    try {
      const tokenRes = await request(new URL('/oauth/token', attempt.origin), {
        method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(15_000),
        body: new URLSearchParams({grant_type: 'authorization_code', code, client_id: options.clientId, redirect_uri: options.redirectUri, code_verifier: attempt.verifier}),
      });
      if (!tokenRes.ok) throw new Error('Token exchange failed');
      const token = await tokenRes.json() as {access_token?: unknown};
      if (typeof token.access_token !== 'string' || !token.access_token) throw new Error('Invalid token response');
      const identityRes = await request(new URL('/api/i', attempt.origin), {
        method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(15_000), body: JSON.stringify({i: token.access_token}),
      });
      if (!identityRes.ok) throw new Error('Identity request failed');
      const identity = await identityRes.json() as {id?: unknown; username?: unknown; name?: unknown};
      if (typeof identity.id !== 'string' || !identity.id || typeof identity.username !== 'string' || !identity.username) throw new Error('Invalid identity');
      const externalUserId = identity.id;
      const username = identity.username;
      const displayName = typeof identity.name === 'string' && identity.name ? identity.name : username;
      const user = await options.prisma.$transaction(async tx => {
        const linked = await tx.misskeyAccount.findUnique({where: {origin_externalUserId: {origin: attempt.origin, externalUserId}}});
        if (attempt.userId && linked && linked.userId !== attempt.userId) throw new Error('IDENTITY_ALREADY_LINKED');
        let owner = linked ? await tx.user.findUniqueOrThrow({where: {id: linked.userId}}) :
          attempt.userId ? await tx.user.findUniqueOrThrow({where: {id: attempt.userId}}) :
          attempt.origin === LEGACY_ORIGIN ? await tx.user.findUnique({where: {misskeyId: externalUserId}}) : null;
        if (!owner) owner = await tx.user.create({data: {displayName, ...(attempt.origin === LEGACY_ORIGIN ? {misskeyId: externalUserId} : {})}});
        const existing = await tx.misskeyAccount.findUnique({where: {userId_origin: {userId: owner.id, origin: attempt.origin}}});
        if (existing && existing.externalUserId !== externalUserId) throw new Error('IDENTITY_ALREADY_LINKED');
        await tx.misskeyAccount.upsert({where: {origin_externalUserId: {origin: attempt.origin, externalUserId}}, create: {origin: attempt.origin, externalUserId, username, userId: owner.id}, update: {username}});
        await tx.user.update({where: {id: owner.id}, data: {displayName: owner.displayName ?? displayName, ...(attempt.origin === LEGACY_ORIGIN ? {misskeyId: externalUserId} : {})}});
        await tx.log.create({data: {userId: owner.id, type: attempt.userId ? 'linkMisskey' : 'loginWithMisskey', data: {origin: attempt.origin, externalUserId}}});
        return owner;
      });
      const jwt = await options.generateLongToken(user);
      return res.cookie('refresh_token', jwt, cookie).json({success: true});
    } catch (error) {
      if (error instanceof Error && error.message === 'IDENTITY_ALREADY_LINKED') return res.status(409).json({success: false, message: 'このアカウントは既に別の連携があります。既存口座を使う場合は、元のAuthアカウントでログインしてから追加してください。'});
      return res.status(502).json({success: false, message: 'Misskeyとの連携に失敗しました。もう一度ログインしてください。'});
    }
  };
  router.post('/', complete);
  router.post('/link', withAuth, complete);
  router.delete('/', withAuth, async (req: AuthRequest, res) => {
    const origin = typeof req.query.origin === 'string' ? req.query.origin : LEGACY_ORIGIN;
    if (!(MISSKEY_ORIGINS as readonly string[]).includes(origin)) return res.status(400).json({success: false});
    const user = req.user!;
    const accounts = await options.prisma.misskeyAccount.count({where: {userId: user.id}});
    if (!user.resoniteUserId && !user.discordId && accounts <= 1) return res.status(409).json({success: false, message: '最後のログイン方法は解除できません。'});
    await options.prisma.$transaction(async tx => {
      await tx.misskeyAccount.deleteMany({where: {userId: user.id, origin}});
      if (origin === LEGACY_ORIGIN) await tx.user.update({where: {id: user.id}, data: {misskeyId: null}});
    });
    return res.json({success: true});
  });
  return router;
}
