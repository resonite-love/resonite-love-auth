import {PrismaClient} from '@prisma/client';
import {linkedIdentities, reconcileIdentity} from './identity.mjs';
import {reconcileBank} from './bank.mjs';

const prisma = new PrismaClient();
try {
  const accounts = await prisma.misskeyAccount.findMany({where: {origin: 'https://misskey.grid-space.io'}});
  let checked = 0;
  let merged = 0;
  for (const account of accounts) {
    const before = await prisma.user.count();
    const identities = await linkedIdentities({origin: account.origin, userId: account.externalUserId, username: account.username});
    if (identities.length !== 2) continue;
    await reconcileIdentity(prisma, identities, account.username, reconcileBank);
    checked++;
    merged += before - await prisma.user.count();
  }
  console.log(JSON.stringify({checkedPairs: checked, mergedAuthAccounts: merged}));
} finally {
  await prisma.$disconnect();
}
