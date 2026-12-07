import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import express from 'express';
import {createBankBalanceRouter} from '../build/bankBalance.mjs';

test('bank balance is read only for the signed-in owner without exposing wallet details', async t => {
  let user = null;
  let calls = 0;
  let reply = () => Response.json({id: 'wallet', balance: '123456789012345678901.12345', accountNumber: 'private'});
  const app = express();
  app.use('/api', createBankBalanceRouter({origin: 'http://localhost', bankOrigin: 'http://bank.local:53450',
    getSession: async () => user, request: async (url, init) => {
      calls++;
      assert.equal(url.href, 'http://bank.local:53450/api/user/auth/owner%2Fid');
      assert.equal(init.redirect, 'error');
      return reply();
    }}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/apps/zoubank/balance';
  try {
    await t.test('anonymous and cross-origin callers cannot request balances', async () => {
      assert.equal((await fetch(url)).status, 401);
      user = {id: 'owner/id'};
      assert.equal((await fetch(url, {headers: {Origin: 'https://untrusted.example'}})).status, 403);
      assert.equal(calls, 0);
    });
    await t.test('uses only the session owner and preserves decimal precision', async () => {
      const response = await fetch(url + '?userId=someone-else');
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.deepEqual(await response.json(), {success: true, status: 'ready', balance: '123456789012345678901.12345'});
    });
    await t.test('zero, missing linkage and upstream failure have distinct results', async () => {
      reply = () => Response.json({id: 'wallet', balance: '0'});
      assert.equal((await (await fetch(url)).json()).balance, '0');
      reply = () => new Response(null, {status: 404});
      assert.deepEqual(await (await fetch(url)).json(), {success: true, status: 'not_linked'});
      reply = () => new Response(null, {status: 503});
      assert.equal((await fetch(url)).status, 502);
      reply = () => Response.json({id: 'wallet', balance: 'NaN'});
      assert.equal((await fetch(url)).status, 502);
      reply = () => { throw new Error('Connection failed'); };
      assert.equal((await fetch(url)).status, 502);
    });
  } finally { server.close(); await once(server, 'close'); }
});
