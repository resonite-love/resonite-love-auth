import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID, generateKeyPairSync} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import sharp from 'sharp';
import {SignJWT, decodeJwt} from 'jose';
import {PrismaClient} from '@prisma/client';
import {createProfileRouter} from '../build/profile.mjs';
import {MAX_AVATAR_SIZE, validateAvatar} from '../build/avatar.mjs';
import {mergeRegistrationAccounts} from '../build/registration.mjs';
import {reconcileIdentity, LEGACY_ORIGIN} from '../build/identity.mjs';

async function sample(width = 64, height = 64, background = '#3366cc', format = 'webp') {
  const bytes = await sharp({create: {width, height, channels: 4, background}}).toFormat(format).toBuffer();
  return 'data:image/' + format + ';base64,' + bytes.toString('base64');
}

test('avatar image validation is bounded and accepts only square raster images', async t => {
  await t.test('accepts unchanged browser output within 100KB', async () => {
    const image = await sample();
    assert.equal(await validateAvatar(image), image);
    assert.ok(image.length < MAX_AVATAR_SIZE);
  });
  await t.test('rejects malformed, mismatched, SVG and oversized payloads', async () => {
    for (const value of [null, '', 'data:image/webp;base64,!!!!',
      'data:image/png;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'),
      'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64'),
      (await sample()).replace('image/webp', 'image/png'),
      'a'.repeat(MAX_AVATAR_SIZE + 1)]) {
      await assert.rejects(validateAvatar(value));
    }
  });
  await t.test('rejects oversized dimensions and non-square images', async () => {
    await assert.rejects(validateAvatar(await sample(64, 32)));
    await assert.rejects(validateAvatar(await sample(257, 257)));
  });
});

test('avatars persist separately from credentials and survive account linking', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /auth_test/);
  const prisma = new PrismaClient();
  const user = await prisma.user.create({data: {displayName: 'Avatar ' + randomUUID()}});
  const other = await prisma.user.create({data: {displayName: 'Other avatar'}});
  const createdIds = [user.id, other.id];
  const image = await sample();
  const secondImage = await sample(64, 64, '#ddaa22');
  const app = express();
  const parseJson = express.json();
  app.use((req, res, next) => req.path === '/api/user/avatar' ? next() : parseJson(req, res, next));
  app.use(cookieParser());
  app.use('/api', createProfileRouter({prisma, origin: 'http://localhost',
    getSession: req => req.cookies.session ? prisma.user.findUnique({where: {id: req.cookies.session}}) : Promise.resolve(null)}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/user/avatar';
  const send = (method, body, headers = {}) => fetch(url, {method,
    headers: {'Content-Type': 'application/json', Cookie: 'session=' + user.id, ...headers},
    ...(body === undefined ? {} : {body: JSON.stringify(body)})});
  try {
    await t.test('rejects anonymous and cross-origin uploads before parsing a large body', async () => {
      assert.equal((await send('PUT', {dataUrl: 'a'.repeat(150000)}, {Cookie: ''})).status, 401);
      assert.equal((await send('PUT', {dataUrl: image}, {Origin: 'https://untrusted.example'})).status, 403);
    });
    await t.test('stores only the current user image and excludes it from session data', async () => {
      const response = await send('PUT', {dataUrl: image, userId: other.id});
      assert.equal(response.status, 200);
      assert.equal((await response.json()).avatarDataUrl, image);
      assert.equal((await prisma.userAvatar.findUniqueOrThrow({where: {userId: user.id}})).dataUrl, image);
      assert.equal(await prisma.userAvatar.findUnique({where: {userId: other.id}}), null);
      const sessionUser = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
      assert.equal(sessionUser.avatar, undefined);
      const {privateKey} = generateKeyPairSync('ed25519');
      const token = await new SignJWT({...sessionUser, long: true}).setProtectedHeader({alg: 'EdDSA'}).sign(privateKey);
      assert.ok(token.length < 4096);
      assert.equal(decodeJwt(token).avatarDataUrl, undefined);
    });
    await t.test('failed or oversized uploads preserve the saved image', async () => {
      assert.equal((await send('PUT', {dataUrl: 'not an image'})).status, 400);
      assert.equal((await send('PUT', {dataUrl: 'x'.repeat(120000)})).status, 413);
      assert.equal((await prisma.userAvatar.findUniqueOrThrow({where: {userId: user.id}})).dataUrl, image);
    });
    await t.test('database enforces the 100KB storage cap', async () => {
      await assert.rejects(prisma.userAvatar.update({where: {userId: user.id}, data: {dataUrl: 'x'.repeat(MAX_AVATAR_SIZE + 1)}}));
      assert.equal((await prisma.userAvatar.findUniqueOrThrow({where: {userId: user.id}})).dataUrl, image);
    });
    await t.test('removal affects only the signed-in account', async () => {
      await prisma.userAvatar.create({data: {userId: other.id, dataUrl: secondImage}});
      assert.equal((await send('DELETE')).status, 200);
      assert.equal(await prisma.userAvatar.findUnique({where: {userId: user.id}}), null);
      assert.equal((await prisma.userAvatar.findUniqueOrThrow({where: {userId: other.id}})).dataUrl, secondImage);
    });
    await t.test('new registration avatar moves to an existing owner without replacing its chosen avatar', async () => {
      for (const targetHasAvatar of [false, true]) {
        const source = await prisma.user.create({data: {registrationPending: true}});
        const target = await prisma.user.create({data: {}});
        createdIds.push(source.id, target.id);
        await prisma.userAvatar.create({data: {userId: source.id, dataUrl: image}});
        if (targetHasAvatar) await prisma.userAvatar.create({data: {userId: target.id, dataUrl: secondImage}});
        await mergeRegistrationAccounts(prisma, source.id, target.id, async () => {});
        assert.equal((await prisma.userAvatar.findUniqueOrThrow({where: {userId: target.id}})).dataUrl, targetHasAvatar ? secondImage : image);
        assert.equal(await prisma.userAvatar.findUnique({where: {userId: source.id}}), null);
      }
    });
    await t.test('automatic verified Misskey reconciliation also preserves the image', async () => {
      const suffix = randomUUID().slice(0, 8);
      const target = await prisma.user.create({data: {misskeyId: 'avatar-old-' + suffix}});
      const source = await prisma.user.create({data: {misskeyAccounts: {create: {
        origin: 'https://misskey.grid-space.io', externalUserId: 'avatar-new-' + suffix, username: 'new'}}}});
      createdIds.push(target.id, source.id);
      await prisma.userAvatar.create({data: {userId: source.id, dataUrl: image}});
      const owner = await reconcileIdentity(prisma, [{origin: LEGACY_ORIGIN, userId: target.misskeyId, username: 'old'},
        {origin: 'https://misskey.grid-space.io', userId: 'avatar-new-' + suffix, username: 'new'}], 'Avatar', async () => {});
      assert.equal(owner.id, target.id);
      assert.equal((await prisma.userAvatar.findUniqueOrThrow({where: {userId: target.id}})).dataUrl, image);
    });
  } finally {
    server.close(); await once(server, 'close');
    await prisma.userAlias.deleteMany({where: {userId: {in: createdIds}}});
    await prisma.log.deleteMany({where: {userId: {in: createdIds}}});
    await prisma.misskeyAccount.deleteMany({where: {userId: {in: createdIds}}});
    await prisma.user.deleteMany({where: {id: {in: createdIds}}});
    await prisma.$disconnect();
  }
});
