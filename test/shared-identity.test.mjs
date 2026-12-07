import test from 'node:test';
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {canonicalUser, findIdentityUser, linkedIdentities, reconcileIdentity, MISSKEY_ORIGINS} from '../build/identity.mjs';

test('verified cross-server identities share one Auth owner', async t => {
  assert.match(process.env.DATABASE_URL ?? '', /auth_test/);
  const prisma = new PrismaClient();
  const pair = [{origin: MISSKEY_ORIGINS[0], userId: 'shared-legacy', username: 'old-name'},
    {origin: MISSKEY_ORIGINS[1], userId: 'shared-grid', username: 'new-name'}];
  try {
    await t.test('resolves either direction without matching names or cache IDs', async () => {
      const request = async (_url, options) => {
        assert.ok(pair.some(identity => identity.userId === JSON.parse(options.body).userId));
        return Response.json({linked: true, available: true, identities: pair});
      };
      assert.deepEqual(await linkedIdentities(pair[0], request), pair);
      assert.deepEqual(await linkedIdentities(pair[1], request), pair);
      await assert.rejects(linkedIdentities(pair[0], async () => Response.json({linked: true, available: false, identities: []})));
      await assert.rejects(linkedIdentities({...pair[0], userId: 'impostor'}, request));
    });
    await t.test('keeps the original owner and records redirects for the accidental account', async () => {
      const old = await prisma.user.create({data: {resoniteUserId: 'U-shared', misskeyId: pair[0].userId}});
      const duplicate = await prisma.user.create({data: {misskeyAccounts: {create: {origin: pair[1].origin, externalUserId: pair[1].userId, username: pair[1].username}}}});
      await prisma.log.create({data: {userId: duplicate.id, type: 'old-event', data: {retained: true}}});
      const bankCalls = [];
      const owner = await reconcileIdentity(prisma, pair, 'Shared', async identity => bankCalls.push(identity));
      assert.equal(owner.id, old.id);
      assert.equal(bankCalls[0].id, old.id);
      assert.ok(bankCalls[0].authUserIds.includes(duplicate.id));
      assert.equal(await prisma.user.findUnique({where: {id: duplicate.id}}), null);
      assert.equal((await canonicalUser(prisma, duplicate.id)).id, old.id);
      assert.equal((await findIdentityUser(prisma, [pair[0]])).id, old.id);
      assert.equal((await findIdentityUser(prisma, [pair[1]])).id, old.id);
      assert.equal((await prisma.log.findFirstOrThrow({where: {type: 'old-event'}})).userId, old.id);
      assert.equal((await reconcileIdentity(prisma, pair, 'Shared', async () => {})).id, old.id);
    });
    await t.test('a bank conflict leaves both Auth accounts unchanged', async () => {
      const identities = pair.map(identity => ({...identity, userId: identity.userId + '-conflict'}));
      const old = await prisma.user.create({data: {misskeyId: identities[0].userId}});
      const duplicate = await prisma.user.create({data: {misskeyAccounts: {create: {origin: identities[1].origin, externalUserId: identities[1].userId, username: 'conflict'}}}});
      await assert.rejects(reconcileIdentity(prisma, identities, 'Conflict', async () => { throw new Error('nonzero duplicate'); }));
      assert.ok(await prisma.user.findUnique({where: {id: old.id}}));
      assert.ok(await prisma.user.findUnique({where: {id: duplicate.id}}));
      assert.equal(await prisma.userAlias.findUnique({where: {id: duplicate.id}}), null);
    });
    await t.test('holds account locks while the bank responds so concurrent updates are retained', async () => {
      const identities = pair.map(identity => ({...identity, userId: identity.userId + '-locked'}));
      const old = await prisma.user.create({data: {misskeyId: identities[0].userId}});
      await prisma.user.create({data: {misskeyAccounts: {create: {origin: identities[1].origin, externalUserId: identities[1].userId, username: 'locked'}}}});
      let update;
      let completed = false;
      await reconcileIdentity(prisma, identities, 'Locked', async () => {
        update = prisma.user.update({where: {id: old.id}, data: {discordId: 'concurrent-discord'}}).then(() => { completed = true; });
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(completed, false);
      });
      await update;
      assert.equal((await prisma.user.findUniqueOrThrow({where: {id: old.id}})).discordId, 'concurrent-discord');
    });
  } finally { await prisma.$disconnect(); }
});
