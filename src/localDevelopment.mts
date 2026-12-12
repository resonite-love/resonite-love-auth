import type {RequestHandler} from 'express';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function localDevelopmentConfig(env: NodeJS.ProcessEnv) {
  if (env.LOCAL_DEV_MODE !== '1') return {enabled: false as const};
  const origin = new URL(env.PUBLIC_URL ?? '');
  const database = new URL(env.DATABASE_URL ?? '');
  const client = new URL(env.OAUTH_CLIENT_ID ?? '');
  if (env.NODE_ENV !== 'development' || origin.protocol !== 'http:' || !loopbackHosts.has(origin.hostname) ||
    origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash ||
    !loopbackHosts.has(database.hostname) || database.pathname !== '/kokoauth_dev' ||
    client.protocol !== 'https:' || client.username || client.password || client.search || client.hash ||
    client.pathname !== '/client-metadata' || loopbackHosts.has(client.hostname)) {
    throw new Error('Local development requires a loopback HTTP app, the dedicated local kokoauth_dev database and public HTTPS OAuth metadata');
  }
  let bankOrigin: string | undefined;
  if (env.BANK_ORIGIN) {
    const bank = new URL(env.BANK_ORIGIN);
    if (bank.protocol !== 'http:' || !loopbackHosts.has(bank.hostname) || bank.username || bank.password ||
      bank.pathname !== '/' || bank.search || bank.hash || bank.origin === origin.origin) {
      throw new Error('Local development BANK_ORIGIN must be a separate loopback HTTP origin');
    }
    bankOrigin = bank.origin;
  }
  // A local Misskey server used only for testing. It becomes one more sign-in and registration choice.
  let misskeyOrigin: string | undefined;
  if (env.LOCAL_MISSKEY_ORIGIN) {
    const misskey = new URL(env.LOCAL_MISSKEY_ORIGIN);
    if (misskey.protocol !== 'http:' || !loopbackHosts.has(misskey.hostname) || misskey.username || misskey.password ||
      misskey.pathname !== '/' || misskey.search || misskey.hash || misskey.origin === origin.origin || misskey.origin === bankOrigin) {
      throw new Error('Local development LOCAL_MISSKEY_ORIGIN must be a separate loopback HTTP origin');
    }
    misskeyOrigin = misskey.origin;
  }
  return {enabled: true as const, origin: origin.origin, clientId: client.href, bankOrigin, misskeyOrigin};
}

export function localDevelopmentApi(origin: string, providers = {resonite: false, discord: false}, bankOrigin?: string, misskeyOrigin?: string): RequestHandler {
  const allowed = new Set(['POST /refresh', 'POST /logout', 'GET /user', 'GET /publickey',
    'PATCH /user', 'DELETE /oauth/resonite', 'GET /apps/zoubank/balance',
    'PUT /user/avatar', 'DELETE /user/avatar',
    'GET /admin/me', 'GET /admin/users', 'GET /admin/service-keys', 'POST /admin/service-keys', 'POST /profiles/lookup',
    'POST /registration/start', 'POST /registration/complete', 'POST /registration/cancel',
    'GET /oauth/misskey/claimAuthLink', 'POST /oauth/misskey', 'POST /oauth/misskey/',
    'POST /oauth/misskey/link', 'DELETE /oauth/misskey', 'DELETE /oauth/misskey/']);
  return (req, res, next) => {
    if (req.path === '/development/login') return res.sendStatus(404);
    if (req.headers.origin && req.headers.origin !== origin) return res.sendStatus(403);
    if (req.method === 'GET' && req.path === '/claim' && bankOrigin) {
      if (req.query.link === new URL('/login', bankOrigin).href) return next();
      return res.status(403).json({success: false, message: '開発用の銀行以外にはトークンを発行できません。'});
    }
    // The local Misskey server asks which Auth user one of its own accounts belongs to. Other servers stay closed.
    if (req.method === 'GET' && req.path === '/user/search' && misskeyOrigin && req.query.misskeyHost === misskeyOrigin) return next();
    if (allowed.has(req.method + ' ' + req.path)) return next();
    if (req.method === 'GET' && /^\/admin\/users\/[^/]+$/.test(req.path)) return next();
    if (req.method === 'DELETE' && /^\/admin\/service-keys\/[^/]+$/.test(req.path)) return next();
    if (req.method === 'GET' && req.path.startsWith('/proxy/resonite/users')) return next();
    if (req.path === '/loginRequest' || req.path === '/login') {
      if (providers.resonite) return next();
      return res.status(503).json({success: false, message: 'Resoniteのログイン用設定がありません。'});
    }
    if (req.path === '/oauth/discord' || req.path === '/oauth/discord/link') {
      if (providers.discord) return next();
      return res.status(503).json({success: false, message: 'Discordのログイン用設定がありません。'});
    }
    return res.status(503).json({success: false, message: 'この開発環境では外部アプリへのトークン発行を無効にしています。'});
  };
}
