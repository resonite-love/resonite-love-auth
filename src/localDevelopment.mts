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
  return {enabled: true as const, origin: origin.origin, clientId: client.href};
}

export function localDevelopmentApi(origin: string, providers = {resonite: false, discord: false}): RequestHandler {
  const allowed = new Set(['POST /refresh', 'POST /logout', 'GET /user', 'GET /publickey',
    'PATCH /user', 'DELETE /oauth/resonite',
    'PUT /user/avatar', 'DELETE /user/avatar',
    'POST /registration/start', 'POST /registration/complete', 'POST /registration/cancel',
    'GET /oauth/misskey/claimAuthLink', 'POST /oauth/misskey', 'POST /oauth/misskey/',
    'POST /oauth/misskey/link', 'DELETE /oauth/misskey', 'DELETE /oauth/misskey/']);
  return (req, res, next) => {
    if (req.path === '/development/login') return res.sendStatus(404);
    if (req.headers.origin && req.headers.origin !== origin) return res.sendStatus(403);
    if (allowed.has(req.method + ' ' + req.path)) return next();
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
