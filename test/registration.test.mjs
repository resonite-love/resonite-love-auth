import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import {once} from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import {PrismaClient} from '@prisma/client';
import {RegistrationFlow, mergeRegistrationAccounts} from '../build/registration.mjs';
import {createOtherLogins} from '../build/otherLogins.mjs';
import {createMisskeyRouter, LEGACY_ORIGIN} from '../build/misskey.mjs';

test('new-registration confirmation and verified account linking', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /auth_test/);
  const prisma = new PrismaClient();
  const suffix = randomUUID();
  const grid = 'https://misskey.grid-space.io';
  const messages = [];
  const reconciliations = [];
  let upstreamId = 'registration-grid-' + suffix;
  let linkedPair = null;
  let discordId = '567890123456789012';
  const getSession = req => req.cookies.refresh_token
    ? prisma.user.findUnique({where: {id: req.cookies.refresh_token}}) : Promise.resolve(null);
  const reconcileBank = async identity => { reconciliations.push(identity); };
  const registration = new RegistrationFlow({prisma, origin: 'http://localhost', getSession, reconcileBank});
  const app = express();
  app.use(express.json(), cookieParser());
  const authenticated = async (req, res, next) => {
    req.user = await getSession(req);
    if (!req.user) return res.sendStatus(401);
    next();
  };
  app.post('/api/registration/start', authenticated, registration.start);
  app.post('/api/registration/complete', authenticated, registration.complete);
  app.post('/api/registration/cancel', authenticated, (req, res) => { registration.cancel(req, res); res.json({success: true}); });
  app.get('/api/user', authenticated, (req, res) => res.json({...req.user, linkingExistingAccount: registration.isLinking(req, req.user)}));
  app.use('/api/oauth/misskey', createMisskeyRouter({prisma, clientId: 'http://localhost', redirectUri: 'http://localhost/callback',
    checkToken: authenticated, generateLongToken: async user => user.id, registration, reconcileBank,
    fetch: async (url) => {
      const path = new URL(url).pathname;
      if (path === '/api/gridspace/identity') return Response.json({available: true, linked: !!linkedPair, identities: linkedPair ?? []});
      if (path === '/oauth/token') return Response.json({access_token: 'test-only-token'});
      return Response.json({id: upstreamId, username: 'registration-test'});
    }}));
  let expectedDiscordChallenge;
  app.use('/api', createOtherLogins({prisma, origin: 'http://localhost', registration, getSession,
    generateLongToken: async user => user.id, discord: {clientId: 'test-client', clientSecret: 'test-only-secret'},
    resonite: {addContact: async () => {}, sendTextMessage: async message => messages.push(message)},
    fetch: async (url, options) => {
      if (String(url).endsWith('/token')) {
        const form = new URLSearchParams(options.body);
        assert.equal(createHash('sha256').update(form.get('code_verifier')).digest('base64url'), expectedDiscordChallenge);
        return Response.json({access_token: 'test-only-discord-token'});
      }
      return Response.json({id: discordId, global_name: 'Discord Test'});
    }}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  async function call(jar, path, body) {
    const response = await fetch(base + path, {method: body === undefined ? 'GET' : 'POST',
      headers: {'Content-Type': 'application/json', Cookie: [...jar].map(([key, value]) => key + '=' + value).join('; ')},
      ...(body === undefined ? {} : {body: JSON.stringify(body)})});
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(';')[0].split('=');
      if (value) jar.set(name, value); else jar.delete(name);
    }
    return response;
  }
  async function misskeyBegin(jar, origin = grid) {
    const response = await call(jar, '/api/oauth/misskey/claimAuthLink?origin=' + encodeURIComponent(origin));
    assert.equal(response.status, 200);
    return new URL((await response.json()).url).searchParams.get('state');
  }
  async function misskeyFinish(jar, state, origin = grid) {
    return call(jar, '/api/oauth/misskey', {state, iss: origin, code: 'test-only-code'});
  }
  async function newUser(name) {
    upstreamId = name + '-' + suffix.slice(0, 8);
    const jar = new Map();
    const response = await misskeyFinish(jar, await misskeyBegin(jar));
    assert.equal(response.status, 200);
    const user = await prisma.user.findUniqueOrThrow({where: {id: jar.get('refresh_token')}});
    assert.equal(user.registrationPending, true);
    return {jar, user};
  }
  try {
    await t.test('cross-origin forms cannot start authentication or linking', async () => {
      const response = await fetch(base + '/api/loginRequest', {method: 'POST',
        headers: {'Content-Type': 'application/json', Origin: 'https://untrusted.example'}, body: JSON.stringify({userId: 'U-attacker'})});
      assert.equal(response.status, 403);
      assert.equal(messages.length, 0);
    });
    await t.test('new users remain pending across sign-ins and can finish without linking', async () => {
      const {jar, user} = await newUser('decline');
      assert.equal((await (await call(jar, '/api/user')).json()).registrationPending, true);
      assert.equal((await misskeyFinish(jar, await misskeyBegin(jar))).status, 200);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: user.id}})).registrationPending, true);
      assert.equal((await call(jar, '/api/registration/complete', {})).status, 200);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: user.id}})).registrationPending, false);
      assert.equal((await call(jar, '/api/registration/start', {})).status, 409);
      const old = await prisma.user.create({data: {displayName: 'Existing before migration'}});
      assert.equal(old.registrationPending, false);
    });
    await t.test('a fresh Resonite proof links the new login into the existing owner', async () => {
      const {jar, user: source} = await newUser('merge-resonite');
      const target = await prisma.user.create({data: {resoniteUserId: 'U-old-' + suffix, displayName: 'Old owner'}});
      assert.equal((await call(jar, '/api/registration/start', {})).status, 200);
      assert.equal((await (await call(jar, '/api/user')).json()).linkingExistingAccount, true);
      assert.equal((await call(jar, '/api/loginRequest', {userId: target.resoniteUserId, lang: 'ja'})).status, 200);
      const otp = messages.at(-1).message.match(/\d{6}/)[0];
      assert.equal((await call(jar, '/api/login', {token: 'not-a-code'})).status, 400);
      assert.equal((await call(jar, '/api/login', {token: otp})).status, 200);
      assert.equal(jar.get('refresh_token'), target.id);
      assert.equal(await prisma.user.findUnique({where: {id: source.id}}), null);
      assert.equal((await prisma.userAlias.findUniqueOrThrow({where: {id: source.id}})).userId, target.id);
      assert.equal((await prisma.misskeyAccount.findFirstOrThrow({where: {userId: target.id}})).externalUserId, 'merge-resonite-' + suffix.slice(0, 8));
      assert.equal((await call(jar, '/api/login', {token: otp})).status, 400);
      assert.ok(reconciliations.at(-1).authUserIds.includes(source.id));
      assert.equal(reconciliations.at(-1).id, target.id);
    });
    await t.test('a fresh legacy Misskey proof adds the first login to its existing owner', async () => {
      const {jar, user: source} = await newUser('merge-legacy');
      const target = await prisma.user.create({data: {misskeyId: 'legacy-owner-' + suffix}});
      await call(jar, '/api/registration/start', {});
      upstreamId = target.misskeyId;
      assert.equal((await misskeyFinish(jar, await misskeyBegin(jar, LEGACY_ORIGIN), LEGACY_ORIGIN)).status, 200);
      assert.equal(jar.get('refresh_token'), target.id);
      assert.equal(await prisma.user.findUnique({where: {id: source.id}}), null);
      assert.equal(await prisma.misskeyAccount.count({where: {userId: target.id}}), 2);
    });
    await t.test('a fresh Discord proof links to the existing owner', async () => {
      const {jar, user: source} = await newUser('merge-discord');
      discordId = '678901234567890123';
      const target = await prisma.user.create({data: {discordId}});
      await call(jar, '/api/registration/start', {});
      const authorize = new URL((await (await call(jar, '/api/oauth/discord')).json()).url);
      expectedDiscordChallenge = authorize.searchParams.get('code_challenge');
      assert.equal((await call(jar, '/api/oauth/discord', {code: 'test-only-code',
        state: authorize.searchParams.get('state'), iss: 'https://discord.com'})).status, 200);
      assert.equal(jar.get('refresh_token'), target.id);
      assert.equal(await prisma.user.findUnique({where: {id: source.id}}), null);
      discordId = '567890123456789012';
    });
    await t.test('already linked Misskey identities merge atomically after the second proof', async () => {
      const {jar, user: source} = await newUser('linked-pair');
      const target = await prisma.user.create({data: {misskeyId: 'linked-old-' + suffix.slice(0, 8)}});
      await call(jar, '/api/registration/start', {});
      linkedPair = [{origin: LEGACY_ORIGIN, userId: target.misskeyId, username: 'old'},
        {origin: grid, userId: upstreamId, username: 'new'}];
      upstreamId = target.misskeyId;
      try {
        assert.equal((await misskeyFinish(jar, await misskeyBegin(jar, LEGACY_ORIGIN), LEGACY_ORIGIN)).status, 200);
        assert.equal(jar.get('refresh_token'), target.id);
        assert.equal(await prisma.user.findUnique({where: {id: source.id}}), null);
        assert.equal(await prisma.misskeyAccount.count({where: {userId: target.id}}), 2);
      } finally { linkedPair = null; }
    });
    await t.test('unknown second identities do not create another user', async () => {
      const {jar, user} = await newUser('unknown-second');
      await call(jar, '/api/registration/start', {});
      const count = await prisma.user.count();
      upstreamId = 'not-registered-' + suffix;
      assert.equal((await misskeyFinish(jar, await misskeyBegin(jar), grid)).status, 409);
      assert.equal(await prisma.user.count(), count);
      assert.ok(await prisma.user.findUnique({where: {id: user.id}}));
      await call(jar, '/api/loginRequest', {userId: 'U-not-registered-' + suffix});
      assert.equal((await call(jar, '/api/login', {token: messages.at(-1).message.match(/\d{6}/)[0]})).status, 409);
      assert.equal(await prisma.user.count(), count);
    });
    await t.test('cancellation and a changed browser session cannot link accounts', async () => {
      const {jar, user} = await newUser('cancel');
      const old = await prisma.user.create({data: {misskeyId: 'old-cancel-' + suffix}});
      await call(jar, '/api/registration/start', {});
      upstreamId = old.misskeyId;
      const state = await misskeyBegin(jar, LEGACY_ORIGIN);
      await call(jar, '/api/registration/cancel', {});
      assert.equal((await misskeyFinish(jar, state, LEGACY_ORIGIN)).status, 403);
      assert.ok(await prisma.user.findUnique({where: {id: user.id}}));
      await call(jar, '/api/registration/start', {});
      const otherState = await misskeyBegin(jar, LEGACY_ORIGIN);
      jar.set('refresh_token', old.id);
      assert.equal((await misskeyFinish(jar, otherState, LEGACY_ORIGIN)).status, 409);
      assert.ok(await prisma.user.findUnique({where: {id: user.id}}));
    });
    await t.test('different logins at one provider and downstream conflicts roll back', async () => {
      const source = await prisma.user.create({data: {registrationPending: true, discordId: 'source-' + suffix}});
      const target = await prisma.user.create({data: {discordId: 'target-' + suffix}});
      await assert.rejects(mergeRegistrationAccounts(prisma, source.id, target.id, reconcileBank), /IDENTITY_ALREADY_LINKED/);
      await prisma.user.update({where: {id: target.id}, data: {discordId: null}});
      await assert.rejects(mergeRegistrationAccounts(prisma, source.id, target.id, async () => { throw new Error('BANK_ACCOUNT_CONFLICT'); }));
      assert.ok(await prisma.user.findUnique({where: {id: source.id}}));
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: target.id}})).discordId, null);
      assert.equal(await prisma.userAlias.findUnique({where: {id: source.id}}), null);
    });
    await t.test('Discord registration validates issuer, state, PKCE, and one-time use', async () => {
      const jar = new Map();
      const start = await call(jar, '/api/oauth/discord');
      const authorize = new URL((await start.json()).url);
      expectedDiscordChallenge = authorize.searchParams.get('code_challenge');
      const body = {code: 'test-only-code', state: authorize.searchParams.get('state'), iss: 'https://discord.com'};
      assert.equal((await call(jar, '/api/oauth/discord', {...body, iss: grid})).status, 400);
      assert.equal((await call(jar, '/api/oauth/discord', body)).status, 200);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: jar.get('refresh_token')}})).registrationPending, true);
      assert.equal((await call(jar, '/api/oauth/discord', body)).status, 400);
    });
    await t.test('Resonite codes cannot be reused by another browser', async () => {
      const jar = new Map();
      await call(jar, '/api/loginRequest', {userId: 'U-new-' + suffix});
      const code = messages.at(-1).message.match(/\d{6}/)[0];
      assert.equal((await call(new Map(), '/api/login', {token: code})).status, 400);
      assert.equal((await call(jar, '/api/login', {token: code})).status, 200);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: jar.get('refresh_token')}})).registrationPending, true);
    });
    await t.test('settings link Resonite to the signed-in owner and permit unlinking', async () => {
      const {jar, user} = await newUser('settings-link');
      await call(jar, '/api/registration/complete', {});
      const count = await prisma.user.count();
      const resoniteId = 'U-settings-' + suffix;
      await call(jar, '/api/loginRequest', {userId: resoniteId, mode: 'link'});
      const code = messages.at(-1).message.match(/\d{6}/)[0];
      assert.equal((await call(jar, '/api/login', {token: code})).status, 200);
      assert.equal(jar.get('refresh_token'), user.id);
      assert.equal(await prisma.user.count(), count);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: user.id}})).resoniteUserId, resoniteId);
      const response = await fetch(base + '/api/oauth/resonite', {method: 'DELETE',
        headers: {Cookie: [...jar].map(([key, value]) => key + '=' + value).join('; ')}});
      assert.equal(response.status, 200);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: user.id}})).resoniteUserId, null);
    });
    await t.test('settings reject stealing a linked Resonite identity and removing the last login', async () => {
      const {jar, user} = await newUser('settings-conflict');
      await call(jar, '/api/registration/complete', {});
      const target = await prisma.user.create({data: {resoniteUserId: 'U-owned-' + suffix}});
      await call(jar, '/api/loginRequest', {userId: target.resoniteUserId, mode: 'link'});
      assert.equal((await call(jar, '/api/login', {token: messages.at(-1).message.match(/\d{6}/)[0]})).status, 409);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: user.id}})).resoniteUserId, null);
      assert.equal((await fetch(base + '/api/oauth/resonite', {method: 'DELETE', headers: {Cookie: 'refresh_token=' + target.id}})).status, 409);
    });
  } finally { server.close(); await once(server, 'close'); await prisma.$disconnect(); }
});
