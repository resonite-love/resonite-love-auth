import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {importSPKI, jwtVerify} from 'jose';
import {reconcileBank} from '../build/bank.mjs';

test('BANK_ORIGIN routes signed reconciliation only to the configured bank', async () => {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  const key = await importSPKI(publicKey.export({type: 'spki', format: 'pem'}), 'EdDSA');
  const identity = {id: 'test-local-owner', authUserIds: ['test-previous-owner'], resoniteUserId: null, displayName: 'Local'};
  let status = 200;
  let requests = 0;
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/api/auth/reconcile');
      const {payload} = await jwtVerify(req.headers.authorization.slice(7), key, {audience: process.env.BANK_ORIGIN});
      assert.equal(payload.purpose, 'reconcile-accounts');
      assert.equal(payload.id, identity.id);
      assert.deepEqual(payload.authUserIds, identity.authUserIds);
      requests++;
      res.writeHead(status).end('{}');
    } catch { res.writeHead(401).end('{}'); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const before = {origin: process.env.BANK_ORIGIN, key: process.env.PRIVATE_KEY};
  process.env.BANK_ORIGIN = 'http://127.0.0.1:' + server.address().port;
  process.env.PRIVATE_KEY = privateKey.export({type: 'pkcs8', format: 'pem'});
  try {
    await reconcileBank(identity);
    status = 409;
    await assert.rejects(reconcileBank(identity), /BANK_ACCOUNT_CONFLICT/);
    status = 503;
    await assert.rejects(reconcileBank(identity), /Bank reconciliation unavailable/);
    assert.equal(requests, 3);
  } finally {
    if (before.origin === undefined) delete process.env.BANK_ORIGIN; else process.env.BANK_ORIGIN = before.origin;
    if (before.key === undefined) delete process.env.PRIVATE_KEY; else process.env.PRIVATE_KEY = before.key;
    server.close();
    await once(server, 'close');
  }
});
