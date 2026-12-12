import {Prisma, PrismaClient, User} from '@prisma/client';
import {moveUserAvatar} from './avatar.mjs';

export const MISSKEY_ORIGINS = ['https://misskey.resonite.love', 'https://misskey.grid-space.io'] as const;
export const LEGACY_ORIGIN = MISSKEY_ORIGINS[0];
export type Identity = {origin: string; userId: string; username: string};
export type BankIdentity = {id: string; authUserIds: string[]; resoniteUserId: string | null; displayName: string | null};

type IdentityDb = PrismaClient | Prisma.TransactionClient;

export async function canonicalUser(prisma: IdentityDb, id: string) {
  const alias = await prisma.userAlias.findUnique({where: {id}, include: {user: true}});
  return alias?.user ?? prisma.user.findUnique({where: {id}});
}

/** standaloneOrigins: servers GridSpace knows nothing about (the local test Misskey), so their accounts are never paired. */
export async function linkedIdentities(identity: Identity, request: typeof fetch = fetch, standaloneOrigins: readonly string[] = []): Promise<Identity[]> {
  if (standaloneOrigins.includes(identity.origin)) return [identity];
  const response = await request('https://misskey.grid-space.io/api/gridspace/identity', {
    method: 'POST', headers: {'Content-Type': 'application/json', 'User-Agent': 'Resonite.Love Auth/1.2 (+https://auth.resonite.love/)'},
    body: JSON.stringify({origin: identity.origin, userId: identity.userId}), signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('Identity verification unavailable');
  const result = await response.json() as {linked?: unknown; available?: unknown; identities?: unknown};
  if (result.available !== true || typeof result.linked !== 'boolean') throw new Error('Identity verification unavailable');
  if (!result.linked) return [identity];
  if (!Array.isArray(result.identities) || result.identities.length !== 2) throw new Error('Invalid linked identities');
  const identities = result.identities as Identity[];
  if (MISSKEY_ORIGINS.some(origin => identities.filter(item => item.origin === origin).length !== 1) ||
    identities.some(item => typeof item.userId !== 'string' || !item.userId || item.userId.length > 32 || typeof item.username !== 'string') ||
    !identities.some(item => item.origin === identity.origin && item.userId === identity.userId)) throw new Error('Invalid linked identities');
  return identities.map(item => item.origin === identity.origin ? identity : item);
}

export async function findIdentityUser(prisma: IdentityDb, identities: Identity[]) {
  for (const identity of [...identities].sort(a => a.origin === LEGACY_ORIGIN ? -1 : 1)) {
    const linked = await prisma.misskeyAccount.findUnique({where: {origin_externalUserId: {origin: identity.origin, externalUserId: identity.userId}}});
    const user = linked ? await canonicalUser(prisma, linked.userId) : identity.origin === LEGACY_ORIGIN
      ? await prisma.user.findUnique({where: {misskeyId: identity.userId}}) : null;
    if (user) return user;
  }
  return null;
}

export async function reconcileIdentity(prisma: PrismaClient, identities: Identity[], displayName: string,
  reconcileBank: (identity: BankIdentity) => Promise<void>, requestedUserId?: string) {
  return prisma.$transaction(async tx => {
  for (const identity of [...identities].sort((a, b) => (a.origin + a.userId).localeCompare(b.origin + b.userId))) {
    const key = identity.origin + ':' + identity.userId;
    await tx.$queryRaw(Prisma.sql`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  }
  const owners: User[] = [];
  for (const identity of identities) {
    const user = await findIdentityUser(tx, [identity]);
    if (user && !owners.some(owner => owner.id === user.id)) owners.push(user);
  }
  const requested = requestedUserId ? await canonicalUser(tx, requestedUserId) : null;
  if (requestedUserId && !requested) throw new Error('IDENTITY_ALREADY_LINKED');
  if (requested && owners.length && !owners.some(owner => owner.id === requested.id)) throw new Error('IDENTITY_ALREADY_LINKED');
  if (requested && !owners.length) owners.push(requested);
  if (owners.length) {
    const ids = owners.map(owner => owner.id);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "User" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "MisskeyAccount" WHERE "userId" IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`);
  }
  const legacy = identities.find(identity => identity.origin === LEGACY_ORIGIN);
  let target = legacy ? await findIdentityUser(tx, [legacy]) : null;
  target ??= owners[0] ?? null;
  const fields = ['resoniteUserId', 'resoniteUsername', 'discordId'] as const;
  for (const field of fields) if (new Set(owners.map(owner => owner[field]).filter(Boolean)).size > 1) throw new Error('IDENTITY_ALREADY_LINKED');
  const combinedAccounts = await tx.misskeyAccount.findMany({where: {userId: {in: owners.map(owner => owner.id)}}});
  for (const origin of new Set<string>([...MISSKEY_ORIGINS, ...identities.map(identity => identity.origin)])) {
    const ids = new Set([...combinedAccounts.filter(account => account.origin === origin).map(account => account.externalUserId),
      ...identities.filter(identity => identity.origin === origin).map(identity => identity.userId)]);
    if (ids.size > 1) throw new Error('IDENTITY_ALREADY_LINKED');
  }
  const oldAliases = await tx.userAlias.findMany({where: {userId: {in: owners.map(owner => owner.id)}}});
  const authUserIds = [...new Set([...owners.map(owner => owner.id), ...oldAliases.map(alias => alias.id)])];
  const values = Object.fromEntries(fields.map(field => [field, owners.find(owner => owner[field])?.[field] ?? null])) as Pick<User, typeof fields[number]>;
  // The bank checks balances and records old wallet IDs before Auth retires duplicate identities.
  if (target && authUserIds.length > 1) await reconcileBank({id: target.id, authUserIds, resoniteUserId: values.resoniteUserId, displayName});
    let owner = target ? await tx.user.findUniqueOrThrow({where: {id: target.id}}) : await tx.user.create({data: {displayName, registrationPending: true}});
    for (const source of owners.filter(user => user.id !== owner.id)) {
      const fresh = await tx.user.findUniqueOrThrow({where: {id: source.id}});
      for (const field of fields) if (fresh[field] !== source[field]) throw new Error('IDENTITY_ALREADY_LINKED');
      await tx.user.update({where: {id: source.id}, data: {resoniteUserId: null, resoniteUsername: null, discordId: null, misskeyId: null}});
      await tx.misskeyAccount.updateMany({where: {userId: source.id}, data: {userId: owner.id}});
      await tx.log.updateMany({where: {userId: source.id}, data: {userId: owner.id}});
      await tx.userAlias.updateMany({where: {userId: source.id}, data: {userId: owner.id}});
      await tx.userAlias.upsert({where: {id: source.id}, create: {id: source.id, userId: owner.id}, update: {userId: owner.id}});
      await moveUserAvatar(tx, source.id, owner.id);
      await tx.user.delete({where: {id: source.id}});
    }
    owner = await tx.user.update({where: {id: owner.id}, data: {...values, displayName: owner.displayName ?? displayName, ...(legacy ? {misskeyId: legacy.userId} : {})}});
    for (const identity of identities) {
      await tx.misskeyAccount.upsert({where: {origin_externalUserId: {origin: identity.origin, externalUserId: identity.userId}},
        create: {origin: identity.origin, externalUserId: identity.userId, username: identity.username, userId: owner.id}, update: {userId: owner.id, username: identity.username}});
    }
    await tx.log.create({data: {userId: owner.id, type: 'reconcileMisskeyIdentity', data: {identities, mergedUserIds: owners.filter(user => user.id !== owner.id).map(user => user.id)}}});
    return owner;
  }, {isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 30_000});
}
