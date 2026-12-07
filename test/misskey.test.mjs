import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import {PrismaClient} from '@prisma/client';
import {createMisskeyRouter, LEGACY_ORIGIN} from '../build/misskey.mjs';

test('Misskey OAuth identity integration with PostgreSQL', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /auth_test/, 'Use only the isolated test database');
  const prisma = new PrismaClient();
  await prisma.userAlias.deleteMany();
  await prisma.misskeyAccount.deleteMany();
  await prisma.log.deleteMany();
  await prisma.user.deleteMany();
  let currentUser;
  let upstreamId = 'same-local-id';
  let upstreamStatus = 200;
  let linkedPair = null;
  const exchanges = [];
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api/oauth/misskey', createMisskeyRouter({
    prisma, clientId: 'http://localhost', redirectUri: 'http://localhost/callback',
    checkToken(req, res, next) { if (!currentUser) return res.sendStatus(401); req.user = currentUser; next(); },
    generateLongToken: async user => `test-session-${user.id}`,
    fetch: async (url, options) => {
      url = new URL(url);
      if (url.pathname === '/api/gridspace/identity') return Response.json({linked: linkedPair !== null, available: true, identities: linkedPair ?? []});
      if (url.pathname === '/oauth/token') {
        exchanges.push(new URLSearchParams(options.body));
        return Response.json({access_token: 'test-upstream-token'}, {status: upstreamStatus});
      }
      assert.equal(JSON.parse(options.body).i, 'test-upstream-token');
      return Response.json({id: upstreamId, username: 'test-user', name: 'Test User'});
    },
  }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/oauth/misskey`;
  const grid = 'https://misskey.grid-space.io';
  async function begin(origin = grid, mode = 'login') {
    const response = await fetch(`${base}/claimAuthLink?${new URLSearchParams({origin, mode})}`);
    assert.equal(response.status, 200);
    const url = new URL((await response.json()).url);
    return {state: url.searchParams.get('state'), cookie: response.headers.get('set-cookie').split(';')[0], url, origin, mode};
  }
  async function finish(flow, extra = {}) {
    return fetch(base + (flow.mode === 'link' ? '/link' : '/'), {method: 'POST', headers: {'Content-Type': 'application/json', Cookie: flow.cookie},
      body: JSON.stringify({code: 'test-code', state: flow.state, iss: flow.origin, ...extra})});
  }
  try {
    await t.test('rejects unapproved hosts and missing state', async () => {
      assert.equal((await fetch(`${base}/claimAuthLink?origin=https://untrusted.invalid`)).status, 400);
      assert.equal((await fetch(base, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'})).status, 400);
    });
    await t.test('registers without Resonite, validates issuer, binds PKCE and rejects replay', async () => {
      const flow = await begin();
      assert.equal(flow.url.searchParams.get('scope'), 'read:account');
      assert.equal(flow.url.searchParams.get('code_challenge_method'), 'S256');
      assert.equal((await finish(flow, {iss: LEGACY_ORIGIN})).status, 400);
      assert.equal((await finish(flow)).status, 200);
      assert.equal((await finish(flow)).status, 400);
      const user = await prisma.user.findFirstOrThrow({where: {misskeyAccounts: {some: {origin: grid}}}});
      assert.equal(user.resoniteUserId, null);
      assert.equal(user.displayName, 'Test User');
      const second = await begin();
      assert.notEqual(second.url.searchParams.get('code_challenge'), flow.url.searchParams.get('code_challenge'));
      assert.ok(exchanges[0].get('code_verifier'));
    });
    await t.test('does not merge equal local IDs from different servers', async () => {
      assert.equal((await finish(await begin(LEGACY_ORIGIN))).status, 200);
      const identities = await prisma.misskeyAccount.findMany({where: {externalUserId: upstreamId}});
      assert.equal(identities.length, 2);
      assert.notEqual(identities[0].userId, identities[1].userId);
    });
    await t.test('adds a new login to the existing owner and rejects stealing another login', async () => {
      currentUser = await prisma.user.create({data: {resoniteUserId: 'U-existing'}});
      upstreamId = 'new-grid-link';
      assert.equal((await finish(await begin(grid, 'link'))).status, 200);
      const identity = await prisma.misskeyAccount.findUniqueOrThrow({where: {origin_externalUserId: {origin: grid, externalUserId: upstreamId}}});
      assert.equal(identity.userId, currentUser.id);
      upstreamId = 'same-local-id';
      assert.equal((await finish(await begin(LEGACY_ORIGIN, 'link'))).status, 409);
      assert.equal(await prisma.misskeyAccount.count({where: {userId: currentUser.id}}), 1);
    });
    await t.test('blocks removing the last login method', async () => {
      currentUser = await prisma.user.findFirstOrThrow({where: {resoniteUserId: null, misskeyAccounts: {some: {origin: grid}}}});
      assert.equal((await fetch(`${base}?origin=${encodeURIComponent(grid)}`, {method: 'DELETE'})).status, 409);
    });
    await t.test('GridSpace login automatically signs in to the previous Resonite OAuth account', async () => {
      currentUser = undefined;
      upstreamId = 'gridAutoUser';
      const old = await prisma.user.create({data: {resoniteUserId: 'U-auto-existing', misskeyId: 'oldAutoUser'}});
      linkedPair = [{origin: LEGACY_ORIGIN, userId: 'oldAutoUser', username: 'different-old-name'},
        {origin: grid, userId: upstreamId, username: 'test-user'}];
      try {
        const before = await prisma.user.count();
        const response = await finish(await begin(grid, 'login'));
        assert.equal(response.status, 200);
        assert.match(response.headers.get('set-cookie'), new RegExp(`refresh_token=test-session-${old.id}`));
        assert.equal(await prisma.user.count(), before);
        for (const identity of linkedPair) {
          const linked = await prisma.misskeyAccount.findUniqueOrThrow({where: {origin_externalUserId: {origin: identity.origin, externalUserId: identity.userId}}});
          assert.equal(linked.userId, old.id);
        }
        upstreamId = 'oldAutoUser';
        const reverse = await finish(await begin(LEGACY_ORIGIN, 'login'));
        assert.equal(reverse.status, 200);
        assert.match(reverse.headers.get('set-cookie'), new RegExp(`refresh_token=test-session-${old.id}`));
      } finally { linkedPair = null; }
    });
    await t.test('does not create an account after upstream failure', async () => {
      currentUser = undefined;
      upstreamId = 'upstream-failed-user';
      upstreamStatus = 503;
      const count = await prisma.user.count();
      assert.equal((await finish(await begin())).status, 502);
      assert.equal(await prisma.user.count(), count);
    });
  } finally {
    server.close();
    await once(server, 'close');
    await prisma.$disconnect();
  }
});
