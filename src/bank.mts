import {importPKCS8, SignJWT} from 'jose';
import type {BankIdentity} from './identity.mjs';

export async function reconcileBank(identity: BankIdentity) {
  const origin = process.env.BANK_ORIGIN ?? 'https://zoubank.resonite.love';
  const key = await importPKCS8(process.env.PRIVATE_KEY!, 'EdDSA');
  const token = await new SignJWT({...identity, purpose: 'reconcile-accounts'})
    .setProtectedHeader({alg: 'EdDSA'}).setAudience(origin).setExpirationTime('60s').sign(key);
  const response = await fetch(new URL('/api/auth/reconcile', origin), {
    method: 'POST', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'}, body: '{}', signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 409) throw new Error('BANK_ACCOUNT_CONFLICT');
  if (!response.ok) throw new Error('Bank reconciliation unavailable');
}
