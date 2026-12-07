import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import {localDevelopmentApi, localDevelopmentConfig} from '../build/localDevelopment.mjs';
import {createMisskeyRouter} from '../build/misskey.mjs';
import {createOAuthMetadataServer} from '../scripts/oauth-metadata.mjs';

const env = {LOCAL_DEV_MODE: '1', NODE_ENV: 'development', PUBLIC_URL: 'http://127.0.0.1:53440/',
  OAUTH_CLIENT_ID: 'https://dev.example/client-metadata',
  DATABASE_URL: 'postgresql://local:local@127.0.0.1:55434/kokoauth_dev'};

test('local development rejects production, remote origins and unrelated databases', () => {
  assert.equal(localDevelopmentConfig({NODE_ENV: 'production'}).enabled, false);
  assert.equal(localDevelopmentConfig(env).enabled, true);
  for (const change of [{NODE_ENV: 'production'}, {PUBLIC_URL: 'https://auth.resonite.love/'},
    {DATABASE_URL: 'postgresql://local:local@db.example/kokoauth_dev'},
    {DATABASE_URL: 'postgresql://local:local@127.0.0.1/neauth'},
    {OAUTH_CLIENT_ID: 'http://127.0.0.1/client-metadata'},
    {OAUTH_CLIENT_ID: 'https://dev.example/client-metadata#fragment'}]) {
    assert.throws(() => localDevelopmentConfig({...env, ...change}));
  }
});

test('local bank integration accepts only a separate loopback origin and its login callback', async () => {
  const bankOrigin = 'http://127.0.0.1:53450';
  assert.equal(localDevelopmentConfig({...env, BANK_ORIGIN: bankOrigin}).bankOrigin, bankOrigin);
  for (const value of ['https://zoubank.resonite.love', 'http://remote.example', env.PUBLIC_URL,
    bankOrigin + '/api', bankOrigin + '?other=1', 'http://user:password@127.0.0.1:53450']) {
    assert.throws(() => localDevelopmentConfig({...env, BANK_ORIGIN: value}));
  }
  const app = express();
  app.use('/api', localDevelopmentApi('http://127.0.0.1:53440', undefined, bankOrigin));
  app.all('*', (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    assert.equal((await fetch(base + '/api/claim?link=' + encodeURIComponent(bankOrigin + '/login'))).status, 204);
    for (const link of ['https://zoubank.resonite.love/login', bankOrigin + '/other',
      'http://127.0.0.1:53451/login', bankOrigin + '/login?other=1']) {
      assert.equal((await fetch(base + '/api/claim?link=' + encodeURIComponent(link))).status, 403);
    }
  } finally { server.close(); await once(server, 'close'); }
});

test('local mode permits real OAuth and denies synthetic login and downstream tokens', async () => {
  const app = express();
  app.use('/api', localDevelopmentApi('http://127.0.0.1:53440'));
  app.all('*', (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const [method, route, status] of [
      ['POST', '/api/development/login', 404], ['GET', '/api/claim', 503],
      ['GET', '/api/oauth/discord', 503], ['POST', '/api/loginRequest', 503],
      ['GET', '/api/oauth/misskey/claimAuthLink', 204], ['POST', '/api/oauth/misskey', 204],
      ['POST', '/api/oauth/misskey/link', 204], ['DELETE', '/api/oauth/misskey', 204]]) {
      assert.equal((await fetch(base + route, {method})).status, status, method + ' ' + route);
    }
    assert.equal((await fetch(base + '/api/oauth/misskey', {method: 'POST', headers: {Origin: 'https://evil.example'}})).status, 403);
  } finally { server.close(); await once(server, 'close'); }
});

test('public metadata server exposes only registration data and the loopback callback', async () => {
  const metadata = createOAuthMetadataServer('http://127.0.0.1:53440/callback');
  metadata.server.listen(0, '127.0.0.1');
  await once(metadata.server, 'listening');
  const base = 'http://127.0.0.1:' + metadata.server.address().port;
  try {
    assert.equal((await fetch(base + '/client-metadata')).status, 503);
    metadata.setClientId('https://dev.example/client-metadata');
    const response = await fetch(base + '/client-metadata');
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.deepEqual(await response.json(), {client_id: 'https://dev.example/client-metadata',
      client_name: 'KokoAuth (local development)', client_uri: 'https://dev.example/',
      redirect_uris: ['http://127.0.0.1:53440/callback']});
    for (const route of ['/', '/api/user', '/api/publickey', '/callback', '/client-metadata?extra=1']) {
      assert.equal((await fetch(base + route)).status, 404);
    }
    assert.equal((await fetch(base + '/client-metadata', {method: 'POST'})).status, 404);
  } finally { metadata.server.close(); await once(metadata.server, 'close'); }
});

test('OAuth cookies follow the callback protocol, not the public metadata protocol', async () => {
  for (const protocol of ['http:', 'https:']) {
    const app = express();
    app.use(cookieParser(), createMisskeyRouter({prisma: {}, clientId: env.OAUTH_CLIENT_ID,
      redirectUri: protocol + '//127.0.0.1:53440/callback',
      checkToken: (_req, res) => res.sendStatus(401), generateLongToken: async () => ''}));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/claimAuthLink');
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Lax/);
      assert.equal(cookie.includes('Secure'), protocol === 'https:');
      const authorize = new URL((await response.json()).url);
      assert.equal(authorize.searchParams.get('client_id'), env.OAUTH_CLIENT_ID);
      assert.equal(authorize.searchParams.get('redirect_uri'), protocol + '//127.0.0.1:53440/callback');
      assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    } finally { server.close(); await once(server, 'close'); }
  }
});

test('configured Discord and Resonite routes remain available locally', async () => {
  const app = express();
  app.use('/api', localDevelopmentApi(env.PUBLIC_URL.slice(0, -1), {resonite: true, discord: true}));
  app.all('*', (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const [method, route] of [['GET', '/api/oauth/discord'], ['POST', '/api/oauth/discord/link'],
      ['POST', '/api/loginRequest'], ['POST', '/api/login'], ['GET', '/api/proxy/resonite/users?name=test']]) {
      assert.equal((await fetch(base + route, {method})).status, 204, route);
    }
  } finally { server.close(); await once(server, 'close'); }
});
