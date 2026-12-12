import {randomBytes, randomUUID, createHash} from 'node:crypto';
import {Router, Request, RequestHandler} from 'express';
import type {PrismaClient, User} from '@prisma/client';

import {MISSKEY_ORIGINS, LEGACY_ORIGIN, linkedIdentities, reconcileIdentity, findIdentityUser, type BankIdentity} from './identity.mjs';
import {authenticationError, type RegistrationFlow} from './registration.mjs';
export {MISSKEY_ORIGINS, LEGACY_ORIGIN} from './identity.mjs';
type AuthRequest = Request & {user?: User};
type Attempt = {origin: string; verifier: string; userId?: string; expires: number; registrationToken?: string; miauth?: boolean};

export function createMisskeyRouter(options: {
  prisma: PrismaClient;
  clientId: string;
  redirectUri: string;
  checkToken: RequestHandler;
  generateLongToken: (user: User) => Promise<string>;
  fetch?: typeof fetch;
  reconcileBank?: (identity: BankIdentity) => Promise<void>;
  registration?: RegistrationFlow;
  /** Local development only: a loopback Misskey server offered as an extra sign-in choice. */
  localOrigin?: string;
}) {
  const router = Router();
  const localOrigins = options.localOrigin ? [options.localOrigin] : [];
  const origins: readonly string[] = [...MISSKEY_ORIGINS, ...localOrigins];
  const attempts = new Map<string, Attempt>();
  const request = options.fetch ?? fetch;
  const secure = new URL(options.redirectUri).protocol === 'https:';
  const cookie = {httpOnly: true, secure, sameSite: 'lax' as const, path: '/'};
  const withAuth: RequestHandler = (req, res, next) => options.checkToken(req, res, next);

  router.get('/claimAuthLink', (req, res, next) => {
    if (req.query.mode === 'link') return withAuth(req, res, next);
    next();
  }, (req: AuthRequest, res) => {
    const origin = typeof req.query.origin === 'string' ? req.query.origin : LEGACY_ORIGIN;
    if (!origins.includes(origin)) return res.status(400).json({success: false, message: 'Unsupported Misskey server'});
    for (const [state, attempt] of attempts) if (attempt.expires <= Date.now()) attempts.delete(state);
    if (attempts.size >= 1000) return res.status(429).json({success: false, message: 'Please try again later'});
    if (origin === options.localOrigin) {
      // The local test server signs in with MiAuth. It needs no public client metadata, so it works without the OAuth tunnel or internet access.
      const session = randomUUID();
      attempts.set(session, {origin, verifier: '', miauth: true, userId: req.query.mode === 'link' ? req.user?.id : undefined, expires: Date.now() + 300_000,
        registrationToken: options.registration?.context(req)});
      const url = new URL('/miauth/' + session, origin);
      url.search = new URLSearchParams({name: 'KokoAuth (local development)', callback: options.redirectUri, permission: 'read:account'}).toString();
      return res.cookie('misskey_oauth', session, {...cookie, maxAge: 300_000}).json({success: true, url: url.href});
    }
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    attempts.set(state, {origin, verifier, userId: req.query.mode === 'link' ? req.user?.id : undefined, expires: Date.now() + 300_000,
      registrationToken: options.registration?.context(req)});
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
      await options.registration?.verify(req, attempt.registrationToken);
      let identity: {id?: unknown; username?: unknown; name?: unknown};
      if (attempt.miauth) {
        // The session is the one-time secret: the server hands the approving account over exactly once.
        const checkRes = await request(new URL('/api/miauth/' + state + '/check', attempt.origin), {
          method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(15_000), body: '{}',
        });
        if (!checkRes.ok) throw new Error('Identity request failed');
        const checked = await checkRes.json() as {ok?: unknown; user?: unknown};
        if (checked.ok !== true || !checked.user || typeof checked.user !== 'object') throw new Error('Invalid identity');
        identity = checked.user;
      } else {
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
        identity = await identityRes.json() as {id?: unknown; username?: unknown; name?: unknown};
      }
      if (typeof identity.id !== 'string' || !identity.id || typeof identity.username !== 'string' || !identity.username) throw new Error('Invalid identity');
      const externalUserId = identity.id;
      const username = identity.username;
      const displayName = typeof identity.name === 'string' && identity.name ? identity.name : username;
      const identities = await linkedIdentities({origin: attempt.origin, userId: externalUserId, username}, request, localOrigins);
      let user: User;
      if (attempt.registrationToken && options.registration) {
        const existing = await findIdentityUser(options.prisma, identities);
        if (!existing) throw new Error('EXISTING_ACCOUNT_NOT_FOUND');
        user = await options.registration.finish(req, res, existing, identities);
      } else {
        user = await reconcileIdentity(options.prisma, identities, displayName, options.reconcileBank ?? (async () => { throw new Error('Bank reconciliation unavailable'); }), attempt.userId);
      }
      await options.prisma.log.create({data: {userId: user.id, type: attempt.userId ? 'linkMisskey' : 'loginWithMisskey', data: {origin: attempt.origin, externalUserId}}});
      const jwt = await options.generateLongToken(user);
      return res.cookie('refresh_token', jwt, cookie).json({success: true, registrationPending: user.registrationPending});
    } catch (error) {
      if (error instanceof Error && error.message === 'EXISTING_ACCOUNT_NOT_FOUND') return res.status(409).json({success: false, message: 'このログイン方法では既存アカウントが見つかりません。以前使っていた方法でログインしてください。'});
      if (options.registration) return authenticationError(res, error);
      if (error instanceof Error && error.message === 'BANK_ACCOUNT_CONFLICT') return res.status(409).json({success: false, message: '連携先の情報を自動で統合できません。運営に確認してください。'});
      if (error instanceof Error && error.message === 'IDENTITY_ALREADY_LINKED') return res.status(409).json({success: false, message: 'このアカウントには別の連携があります。元のResoAuthアカウントでログインしてから追加してください。'});
      return res.status(502).json({success: false, message: 'Misskeyとの連携に失敗しました。もう一度ログインしてください。'});
    }
  };
  router.post('/', complete);
  router.post('/link', withAuth, complete);
  router.delete('/', withAuth, async (req: AuthRequest, res) => {
    const origin = typeof req.query.origin === 'string' ? req.query.origin : LEGACY_ORIGIN;
    if (!origins.includes(origin)) return res.status(400).json({success: false});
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
