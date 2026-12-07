import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import {createOtherLogins} from '../build/otherLogins.mjs';

test('login origin checks do not intercept public APIs mounted after the router', async () => {
  const origin = 'https://auth.resonite.love';
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api', createOtherLogins({prisma: {}, origin,
    registration: {cookie: {}, context: () => undefined, verify: async () => {}},
    getSession: async () => null, generateLongToken: async () => '',
    resonite: {}, discord: {clientId: 'test', clientSecret: 'test'}}));
  app.get('/api/user/search', (_req, res) => res.json({success: true, data: {id: 'existing-owner'}}));
  app.get('/api/publickey', (_req, res) => res.json({key: 'public-key'}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const caller of ['https://misskey.grid-space.io', 'https://misskey.resonite.love']) {
      for (const route of ['/api/user/search?misskeyId=existing', '/api/publickey']) {
        const response = await fetch(base + route, {headers: {Origin: caller}});
        assert.equal(response.status, 200, caller + ' ' + route);
      }
    }
    for (const [method, route] of [['POST', '/api/loginRequest'], ['POST', '/api/login'],
      ['GET', '/api/oauth/discord'], ['POST', '/api/oauth/discord'],
      ['POST', '/api/oauth/discord/link'], ['DELETE', '/api/oauth/discord'], ['DELETE', '/api/oauth/resonite']]) {
      const response = await fetch(base + route, {method, headers: {Origin: 'https://misskey.grid-space.io'}});
      assert.equal(response.status, 403, method + ' ' + route);
    }
    const allowed = await fetch(base + '/api/oauth/discord', {headers: {Origin: origin}});
    assert.equal(allowed.status, 200);
    assert.equal((await allowed.json()).success, true);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
