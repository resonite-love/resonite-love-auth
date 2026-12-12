import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import {PrismaClient} from '@prisma/client';
import {localDevelopmentApi, localDevelopmentConfig} from '../build/localDevelopment.mjs';
import {createMisskeyRouter} from '../build/misskey.mjs';
import {findIdentityUser, linkedIdentities} from '../build/identity.mjs';

const env = {LOCAL_DEV_MODE: '1', NODE_ENV: 'development', PUBLIC_URL: 'http://127.0.0.1:53440/',
  OAUTH_CLIENT_ID: 'https://dev.example/client-metadata',
  DATABASE_URL: 'postgresql://local:local@127.0.0.1:55434/kokoauth_dev'};
const local = 'http://localhost:3210';

test('the local test Misskey must be a separate loopback HTTP origin', () => {
  assert.equal(localDevelopmentConfig(env).misskeyOrigin, undefined);
  assert.equal(localDevelopmentConfig({...env, LOCAL_MISSKEY_ORIGIN: local}).misskeyOrigin, local);
  assert.equal(localDevelopmentConfig({...env, LOCAL_MISSKEY_ORIGIN: 'http://127.0.0.1:3000/'}).misskeyOrigin, 'http://127.0.0.1:3000');
  for (const value of ['https://misskey.grid-space.io', 'http://misskey.example', 'https://localhost:3210', env.PUBLIC_URL,
    local + '/api', local + '?other=1', 'http://user:password@localhost:3210']) {
    assert.throws(() => localDevelopmentConfig({...env, LOCAL_MISSKEY_ORIGIN: value}), value);
  }
  assert.throws(() => localDevelopmentConfig({...env, BANK_ORIGIN: 'http://127.0.0.1:53450', LOCAL_MISSKEY_ORIGIN: 'http://127.0.0.1:53450'}));
  // Outside local development the setting is ignored altogether.
  assert.deepEqual(localDevelopmentConfig({NODE_ENV: 'production', LOCAL_MISSKEY_ORIGIN: local}), {enabled: false});
});

test('account lookup is open only to the configured local Misskey', async () => {
  for (const configured of [local, undefined]) {
    const app = express();
    app.use('/api', localDevelopmentApi('http://127.0.0.1:53440', undefined, undefined, configured));
    app.all('*', (_req, res) => res.sendStatus(204));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const search = host => fetch('http://127.0.0.1:' + server.address().port + '/api/user/search?' + new URLSearchParams({misskeyId: 'abc', misskeyHost: host}));
      assert.equal((await search(local)).status, configured ? 204 : 503);
      assert.equal((await search('https://misskey.grid-space.io')).status, 503);
      assert.equal((await search('http://localhost:9999')).status, 503);
    } finally { server.close(); await once(server, 'close'); }
  }
});

test('local test Misskey sign-in with PostgreSQL', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /auth_test/, 'Use only the isolated test database');
  const prisma = new PrismaClient();
  await prisma.userAlias.deleteMany();
  await prisma.misskeyAccount.deleteMany();
  await prisma.log.deleteMany();
  await prisma.user.deleteMany();
  let currentUser;
  let upstreamId = 'local-tester';
  let approved = true;
  const requested = [];
  const upstream = async (url, options) => {
    url = new URL(url);
    requested.push(url.origin + url.pathname);
    assert.equal(options.method, 'POST');
    assert.match(url.pathname, /^\/api\/miauth\/[0-9a-f-]{36}\/check$/);
    return Response.json(approved ? {ok: true, token: 'unused-upstream-token', user: {id: upstreamId, username: 'tester', name: 'Local Tester'}} : {ok: false});
  };
  const start = async localOrigin => {
    const app = express();
    app.use(express.json(), cookieParser());
    app.use('/api/oauth/misskey', createMisskeyRouter({
      prisma, clientId: 'https://dev.example/client-metadata', redirectUri: 'http://127.0.0.1:53440/callback', localOrigin,
      checkToken(req, res, next) { if (!currentUser) return res.sendStatus(401); req.user = currentUser; next(); },
      generateLongToken: async user => `test-session-${user.id}`, fetch: upstream,
    }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {server, base: `http://127.0.0.1:${server.address().port}/api/oauth/misskey`};
  };
  const enabled = await start(local);
  const disabled = await start(undefined);
  async function begin(mode = 'login') {
    const response = await fetch(`${enabled.base}/claimAuthLink?${new URLSearchParams({origin: local, mode})}`);
    assert.equal(response.status, 200);
    const url = new URL((await response.json()).url);
    return {state: url.pathname.split('/')[2], cookie: response.headers.get('set-cookie').split(';')[0], url, mode};
  }
  // The browser comes back with ?session=…; the frontend sends it as both code and state.
  const finish = (flow, cookie = flow.cookie) => fetch(enabled.base + (flow.mode === 'link' ? '/link' : '/'), {method: 'POST',
    headers: {'Content-Type': 'application/json', Cookie: cookie}, body: JSON.stringify({code: flow.state, state: flow.state, iss: local})});
  try {
    await t.test('is not offered unless configured', async () => {
      assert.equal((await fetch(`${disabled.base}/claimAuthLink?${new URLSearchParams({origin: local})}`)).status, 400);
      assert.equal((await fetch(`${enabled.base}/claimAuthLink?origin=http://localhost:9999`)).status, 400);
    });
    await t.test('registers a new owner through the local server without asking GridSpace', async () => {
      const flow = await begin();
      assert.equal(flow.url.origin, local);
      assert.match(flow.url.pathname, /^\/miauth\/[0-9a-f-]{36}$/);
      assert.equal(flow.url.searchParams.get('callback'), 'http://127.0.0.1:53440/callback');
      assert.equal(flow.url.searchParams.get('permission'), 'read:account');
      assert.equal(flow.url.searchParams.has('client_id'), false);
      assert.equal(flow.cookie, 'misskey_oauth=' + flow.state);
      assert.equal((await finish(flow, 'misskey_oauth=another-browser')).status, 400);
      assert.equal(requested.length, 0);
      assert.equal((await finish(flow)).status, 200);
      assert.equal((await finish(flow)).status, 400);
      assert.deepEqual(requested, [local + '/api/miauth/' + flow.state + '/check']);
      const account = await prisma.misskeyAccount.findFirstOrThrow({where: {origin: local}, include: {user: true}});
      assert.equal(account.externalUserId, 'local-tester');
      assert.equal(account.user.displayName, 'Local Tester');
      assert.equal(account.user.misskeyId, null);
      currentUser = account.user;
    });
    await t.test('the same local account signs in to the same owner and can be looked up', async () => {
      assert.equal((await finish(await begin())).status, 200);
      assert.equal(await prisma.user.count(), 1);
      const identities = await linkedIdentities({origin: local, userId: 'local-tester', username: ''},
        async () => { throw new Error('GridSpace must not be asked about a local account'); }, [local]);
      assert.equal((await findIdentityUser(prisma, identities)).id, currentUser.id);
    });
    await t.test('an unapproved or already used session creates nothing', async () => {
      approved = false;
      const count = await prisma.user.count();
      assert.equal((await finish(await begin())).status, 502);
      assert.equal(await prisma.user.count(), count);
      approved = true;
    });
    await t.test('one owner cannot hold two accounts of the local server', async () => {
      upstreamId = 'another-local-account';
      assert.equal((await finish(await begin('link'))).status, 409);
      assert.equal(await prisma.misskeyAccount.count({where: {origin: local}}), 1);
    });
    await t.test('the local account can be unlinked only while another sign-in method remains', async () => {
      const remove = () => fetch(`${enabled.base}?${new URLSearchParams({origin: local})}`, {method: 'DELETE'});
      assert.equal((await remove()).status, 409);
      currentUser = await prisma.user.update({where: {id: currentUser.id}, data: {discordId: 'test-discord'}});
      assert.equal((await remove()).status, 200);
      assert.equal(await prisma.misskeyAccount.count({where: {origin: local}}), 0);
    });
  } finally {
    for (const {server} of [enabled, disabled]) { server.close(); await once(server, 'close'); }
    await prisma.$disconnect();
  }
});
