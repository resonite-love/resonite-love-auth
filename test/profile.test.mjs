import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import {PrismaClient} from '@prisma/client';
import {createProfileRouter} from '../build/profile.mjs';

test('profile names are persisted only for the authenticated account', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /auth_test/);
  const prisma = new PrismaClient();
  const user = await prisma.user.create({data: {displayName: 'Before-' + randomUUID()}});
  const other = await prisma.user.create({data: {displayName: 'Other user'}});
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api', createProfileRouter({prisma, origin: 'http://localhost',
    getSession: req => req.cookies.session ? prisma.user.findUnique({where: {id: req.cookies.session}}) : Promise.resolve(null)}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/user';
  const patch = (body, headers = {}) => fetch(url, {method: 'PATCH',
    headers: {'Content-Type': 'application/json', Cookie: 'session=' + user.id, ...headers}, body: JSON.stringify(body)});
  try {
    await t.test('rejects anonymous and cross-origin writes', async () => {
      assert.equal((await patch({displayName: 'Anonymous'}, {Cookie: ''})).status, 401);
      assert.equal((await patch({displayName: 'Cross-origin'}, {Origin: 'https://untrusted.example'})).status, 403);
    });
    await t.test('rejects empty, multiline and excessively long names', async () => {
      for (const displayName of ['', '   ', 'a'.repeat(101), 'first\nsecond']) {
        assert.equal((await patch({displayName})).status, 400);
      }
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: user.id}})).displayName, user.displayName);
    });
    await t.test('persists Unicode names and ignores another account ID in the request', async () => {
      const response = await patch({displayName: '  ここあ 🌿  ', id: other.id, discordId: 'not-allowed'});
      assert.equal(response.status, 200);
      assert.equal((await response.json()).displayName, 'ここあ 🌿');
      const saved = await prisma.user.findUniqueOrThrow({where: {id: user.id}});
      assert.equal(saved.displayName, 'ここあ 🌿');
      assert.equal(saved.discordId, null);
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: other.id}})).displayName, 'Other user');
    });
  } finally {
    server.close(); await once(server, 'close');
    await prisma.log.deleteMany({where: {userId: {in: [user.id, other.id]}}});
    await prisma.user.deleteMany({where: {id: {in: [user.id, other.id]}}});
    await prisma.$disconnect();
  }
});
