import {createHash, randomBytes, randomInt, timingSafeEqual} from 'node:crypto';
import {Router} from 'express';
import type {Request, Response} from 'express';
import type {PrismaClient, User} from '@prisma/client';
import {RegistrationError, authenticationError, type RegistrationFlow} from './registration.mjs';

type Context = {registrationToken?: string; sessionUserId?: string};
type Otp = Context & {userId: string; code: string; expires: number; tries: number; mode: 'login' | 'link'};
type DiscordAttempt = Context & {mode: 'login' | 'link'; verifier: string; expires: number};
export function createOtherLogins(options: {
  prisma: PrismaClient;
  origin: string;
  registration: RegistrationFlow;
  getSession: (req: Request) => Promise<User | null>;
  generateLongToken: (user: User) => Promise<string>;
  resonite: {addContact: (input: {targetUserId: string}) => unknown; sendTextMessage: (input: {targetUserId: string; message: string}) => unknown};
  discord: {clientId: string; clientSecret: string};
  fetch?: typeof fetch;
}) {
  const router = Router();
  const request = options.fetch ?? fetch;
  const cookie = options.registration.cookie;
  const otps = new Map<string, Otp>();
  const discordAttempts = new Map<string, DiscordAttempt>();
  const redirectUri = new URL('/', options.origin).href;
  router.use(['/loginRequest', '/login', '/oauth/resonite', '/oauth/discord'], (req, res, next) => {
    if (req.headers.origin && req.headers.origin !== new URL(options.origin).origin) return res.sendStatus(403);
    next();
  });
  function prune<T extends {expires: number}>(map: Map<string, T>) {
    for (const [key, value] of map) if (value.expires <= Date.now()) map.delete(key);
    if (map.size >= 1000) throw new RegistrationError(429, '時間を置いてやり直してください。');
  }
  async function context(req: Request): Promise<Context> {
    const registrationToken = options.registration.context(req);
    await options.registration.verify(req, registrationToken);
    return {registrationToken, sessionUserId: (await options.getSession(req))?.id};
  }
  async function verify(req: Request, attempt: Context) {
    await options.registration.verify(req, attempt.registrationToken);
    if ((await options.getSession(req))?.id !== attempt.sessionUserId) {
      throw new RegistrationError(403, '認証中にアカウントが変わりました。もう一度ログインしてください。');
    }
  }
  async function finish(req: Request, res: Response, user: User, type: string) {
    user = await options.registration.finish(req, res, user);
    await options.prisma.log.create({data: {userId: user.id, type, data: {}}});
    return res.cookie('refresh_token', await options.generateLongToken(user), cookie)
      .json({success: true, registrationPending: user.registrationPending});
  }
  router.post('/loginRequest', async (req, res) => {
    try {
      const userId = typeof req.body.userId === 'string' ? req.body.userId.trim() : '';
      if (!userId || userId.length > 160) throw new RegistrationError(400, 'Resoniteのユーザーを選択してください。');
      const bound = await context(req);
      const mode = req.body.mode === 'link' ? 'link' : 'login';
      if (mode === 'link' && !bound.sessionUserId) throw new RegistrationError(401, 'ログインしてください。');
      prune(otps);
      const id = randomBytes(32).toString('base64url');
      const code = String(randomInt(1000000)).padStart(6, '0');
      const previous = req.cookies?.resonite_login;
      if (typeof previous === 'string') otps.delete(previous);
      otps.set(id, {...bound, userId, code, expires: Date.now() + 5 * 60000, tries: 0, mode});
      try {
        await options.resonite.addContact({targetUserId: userId});
        const prefix = req.body.lang === 'en' ? 'Your authentication code is ' :
          req.body.lang === 'ko' ? '인증 코드는 ' : '認証コードは ';
        await options.resonite.sendTextMessage({targetUserId: userId, message: prefix + code});
      } catch (error) { otps.delete(id); throw error; }
      return res.cookie('resonite_login', id, {...cookie, maxAge: 5 * 60000}).json({success: true});
    } catch (error) { return authenticationError(res, error); }
  });
  router.post('/login', async (req, res) => {
    try {
      const id = req.cookies?.resonite_login;
      const attempt = otps.get(id);
      if (!attempt || attempt.expires <= Date.now() || attempt.tries >= 5) {
        if (typeof id === 'string') otps.delete(id);
        throw new RegistrationError(400, '認証コードの有効期限が切れました。再送してください。');
      }
      await verify(req, attempt);
      attempt.tries++;
      const code = req.body.token;
      if (typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        !timingSafeEqual(Buffer.from(code), Buffer.from(attempt.code))) {
        throw new RegistrationError(400, '認証コードが違います。');
      }
      otps.delete(id);
      res.clearCookie('resonite_login', cookie);
      let user = await options.prisma.user.findUnique({where: {resoniteUserId: attempt.userId}});
      if (attempt.mode === 'link') {
        const current = await options.getSession(req);
        if (!current) throw new RegistrationError(401, 'ログインしてください。');
        if ((user && user.id !== current.id) || (current.resoniteUserId && current.resoniteUserId !== attempt.userId)) {
          throw new RegistrationError(409, 'このResoniteアカウントは別のKokoAuthアカウントに連携されています。');
        }
        user = await options.prisma.user.update({where: {id: current.id}, data: {resoniteUserId: attempt.userId}});
        return await finish(req, res, user, 'linkResonite');
      }
      if (!user && attempt.registrationToken) throw new RegistrationError(409, 'このResoniteアカウントでは既存アカウントが見つかりません。以前使っていた方法でログインしてください。');
      if (!user) user = await options.prisma.user.upsert({where: {resoniteUserId: attempt.userId},
        create: {resoniteUserId: attempt.userId, registrationPending: true}, update: {}});
      return await finish(req, res, user, 'loginWithResonite');
    } catch (error) { return authenticationError(res, error); }
  });
  router.delete('/oauth/resonite', async (req, res) => {
    try {
      const user = await options.getSession(req);
      if (!user) throw new RegistrationError(401, 'ログインしてください。');
      if (!user.discordId && !user.misskeyId && !(await options.prisma.misskeyAccount.count({where: {userId: user.id}}))) {
        throw new RegistrationError(409, '最後のログイン方法は解除できません。');
      }
      await options.prisma.user.update({where: {id: user.id}, data: {resoniteUserId: null, resoniteUsername: null}});
      await options.prisma.log.create({data: {userId: user.id, type: 'unlinkResonite', data: {}}});
      return res.json({success: true});
    } catch (error) { return authenticationError(res, error); }
  });
  router.get('/oauth/discord', async (req, res) => {
    try {
      const bound = await context(req);
      const mode = req.query.mode === 'link' ? 'link' : 'login';
      if (mode === 'link' && !bound.sessionUserId) throw new RegistrationError(401, 'ログインしてください。');
      prune(discordAttempts);
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      discordAttempts.set(state, {...bound, mode, verifier, expires: Date.now() + 5 * 60000});
      const url = new URL('https://discord.com/oauth2/authorize');
      url.search = new URLSearchParams({client_id: options.discord.clientId, response_type: 'code',
        scope: 'identify', redirect_uri: redirectUri, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256'}).toString();
      return res.cookie('discord_oauth', state, {...cookie, maxAge: 5 * 60000}).json({success: true, url: url.href});
    } catch (error) { return authenticationError(res, error); }
  });
  async function discordComplete(req: Request, res: Response, mode: 'login' | 'link') {
    try {
      const {code, state, iss} = req.body;
      const attempt = typeof state === 'string' ? discordAttempts.get(state) : undefined;
      if (!attempt || attempt.mode !== mode || attempt.expires <= Date.now() ||
        req.cookies?.discord_oauth !== state || iss !== 'https://discord.com' ||
        typeof code !== 'string' || !code) throw new RegistrationError(400, 'Discordの認証をやり直してください。');
      await verify(req, attempt);
      discordAttempts.delete(state);
      res.clearCookie('discord_oauth', cookie);
      const response = await request('https://discord.com/api/oauth2/token', {method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({client_id: options.discord.clientId, client_secret: options.discord.clientSecret,
          grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: attempt.verifier})});
      if (!response.ok) throw new Error('Discord token exchange failed');
      const token = await response.json();
      if (typeof token.access_token !== 'string') throw new Error('Invalid Discord token');
      const identityResponse = await request('https://discord.com/api/users/@me', {
        headers: {Authorization: 'Bearer ' + token.access_token}, signal: AbortSignal.timeout(15000)});
      if (!identityResponse.ok) throw new Error('Discord identity request failed');
      const identity = await identityResponse.json();
      if (typeof identity.id !== 'string' || !/^\d+$/.test(identity.id)) throw new Error('Invalid Discord identity');
      let user = await options.prisma.user.findUnique({where: {discordId: identity.id}});
      if (mode === 'link') {
        const session = await options.getSession(req);
        if (!session) throw new RegistrationError(401, 'ログインしてください。');
        if ((user && user.id !== session.id) || (session.discordId && session.discordId !== identity.id)) {
          throw new RegistrationError(409, '別のアカウントに連携済みです。');
        }
        user = await options.prisma.user.update({where: {id: session.id}, data: {discordId: identity.id}});
      } else if (!user) {
        if (attempt.registrationToken) throw new RegistrationError(409, 'このDiscordアカウントでは既存アカウントが見つかりません。以前使っていた方法でログインしてください。');
        user = await options.prisma.user.upsert({where: {discordId: identity.id},
          create: {discordId: identity.id, displayName: typeof identity.global_name === 'string' ? identity.global_name : null,
            registrationPending: true}, update: {}});
      }
      return await finish(req, res, user, mode === 'link' ? 'linkDiscord' : 'loginWithDiscord');
    } catch (error) { return authenticationError(res, error); }
  }
  router.post('/oauth/discord', (req, res) => discordComplete(req, res, 'login'));
  router.post('/oauth/discord/link', (req, res) => discordComplete(req, res, 'link'));
  router.delete('/oauth/discord', async (req, res) => {
    try {
      const user = await options.getSession(req);
      if (!user) throw new RegistrationError(401, 'ログインしてください。');
      if (!user.resoniteUserId && !(await options.prisma.misskeyAccount.count({where: {userId: user.id}}))) {
        throw new RegistrationError(409, '最後のログイン方法は解除できません。');
      }
      await options.prisma.user.update({where: {id: user.id}, data: {discordId: null}});
      return res.json({success: true});
    } catch (error) { return authenticationError(res, error); }
  });
  return router;
}
