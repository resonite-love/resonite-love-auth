import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setImmediate} from 'node:timers/promises';
import {once} from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import {createOtherLogins} from '../build/otherLogins.mjs';

const require = createRequire(new URL('../vendor/resonite-client-beta/dist/index.js', import.meta.url));
const {Resonite} = require('resonite-client-beta');
const axios = require('axios').default;
const {HubConnectionBuilder, HubConnectionState} = require('@microsoft/signalr');

function setup(t) {
  const connections = [];
  const logs = [];
  let logins = 0;
  let automaticReconnect = 0;
  for (const level of ['log', 'info', 'error']) t.mock.method(console, level, (...args) => logs.push(args));
  t.mock.method(axios, 'post', async (url, _body, options) => {
    assert.equal(options.timeout, 15000);
    if (url.endsWith('/userSessions')) {
      logins++;
      await setImmediate();
      return {data: {entity: {userId: 'U-test-bot', token: 'test-session-token-' + logins}}};
    }
    return {data: {connectionToken: 'test-only-negotiation-token'}};
  });
  t.mock.method(HubConnectionBuilder.prototype, 'withAutomaticReconnect', function () { automaticReconnect++; return this; });
  t.mock.method(HubConnectionBuilder.prototype, 'build', () => {
    const connection = {
      state: HubConnectionState.Disconnected, stops: 0, contacts: [], messages: [],
      async start() { this.state = HubConnectionState.Connected; },
      async stop() { this.stops++; this.state = HubConnectionState.Disconnected; },
      async invoke(method, data) { this.contacts.push({method, data}); },
      async send(method, data) { this.messages.push({method, data}); },
    };
    connections.push(connection);
    return connection;
  });
  return {client: new Resonite(), connections, logs, loginCount: () => logins, reconnectCount: () => automaticReconnect};
}
const credentials = {username: 'test-only-bot', password: 'test-only-password'};

test('a lost connection is replaced with one fresh session for concurrent requests', async t => {
  const state = setup(t);
  await state.client.login(credentials);
  assert.equal(state.reconnectCount(), 1);
  state.connections[0].state = HubConnectionState.Disconnected;
  await Promise.all(Array.from({length: 8}, () => state.client.addContact({targetUserId: 'U-test-recipient'})));
  assert.equal(state.loginCount(), 2);
  assert.equal(state.connections[0].stops, 1);
  assert.equal(state.connections[1].contacts.length, 8);
  assert.equal(state.reconnectCount(), 2);
  assert.deepEqual(state.logs, []);
});

test('a reconnecting transport is stopped before replacing the session', async t => {
  const state = setup(t);
  await state.client.login(credentials);
  state.connections[0].state = HubConnectionState.Reconnecting;
  await state.client.sendTextMessage({targetUserId: 'U-test-recipient', message: 'test-only-code'});
  assert.equal(state.loginCount(), 2);
  assert.equal(state.connections[0].stops, 1);
  assert.equal(state.connections[1].messages.length, 1);
});

test('message sending waits for transport completion and propagates failure', async t => {
  const state = setup(t);
  await state.client.login(credentials);
  let failSend;
  state.connections[0].send = () => new Promise((_resolve, reject) => { failSend = reject; });
  let completed = false;
  const delivery = state.client.sendTextMessage({targetUserId: 'U-test-recipient', message: '認証コードは 123456'});
  delivery.then(() => { completed = true; }, () => {});
  await setImmediate();
  assert.equal(completed, false);
  failSend(new Error('Disconnected during send'));
  await assert.rejects(delivery, /Disconnected during send/);
  assert.deepEqual(state.logs, []);
});

test('upstream login failures reject safely and do not prevent a later retry', {timeout: 2000}, async t => {
  const state = setup(t);
  const original = axios.post;
  axios.post = async () => { throw new Error('raw error with test-only-password'); };
  await assert.rejects(state.client.login(credentials), /^Error: Resonite authentication is unavailable$/);
  axios.post = original;
  await state.client.login(credentials);
  assert.equal(state.connections[0].state, HubConnectionState.Connected);
  assert.deepEqual(state.logs, []);
});

test('hub startup failures reject rather than leaving login pending', {timeout: 2000}, async t => {
  const state = setup(t);
  const original = HubConnectionBuilder.prototype.build;
  HubConnectionBuilder.prototype.build = function () {
    const connection = original.call(this);
    connection.start = async () => { throw new Error('test-only transport failure'); };
    return connection;
  };
  await assert.rejects(state.client.login(credentials), /^Error: Resonite connection is unavailable$/);
  assert.equal(state.client.hubConnection, undefined);
  assert.equal(state.connections[0].stops, 1);
  assert.deepEqual(state.logs, []);
});

test('missing login fails instead of silently dropping a message', async t => {
  const state = setup(t);
  await assert.rejects(state.client.addContact({targetUserId: 'U-test-recipient'}), /login is required/);
  await assert.rejects(state.client.sendTextMessage({targetUserId: 'U-test-recipient', message: 'test-only-code'}), /login is required/);
  assert.equal(state.connections.length, 0);
});

test('the login endpoint recovers from disconnect and does not issue an OTP cookie after failed sending', async t => {
  const state = setup(t);
  await state.client.login(credentials);
  const app = express();
  app.use(express.json(), cookieParser());
  app.use('/api', createOtherLogins({prisma: {}, origin: 'http://localhost',
    registration: {cookie: {}, context: () => undefined, verify: async () => {}},
    getSession: async () => null, generateLongToken: async () => '',
    resonite: state.client, discord: {clientId: 'test', clientSecret: 'test'}}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/loginRequest';
  const request = () => fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({userId: 'U-test-recipient', lang: 'ja'})});
  try {
    state.connections[0].state = HubConnectionState.Disconnected;
    const sent = await request();
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).success, true);
    assert.match(sent.headers.get('set-cookie'), /resonite_login=/);
    assert.match(state.connections[1].messages[0].data.content, /^認証コードは \d{6}$/);
    assert.equal(state.loginCount(), 2);
    state.connections[1].send = async () => { throw new Error('Disconnected during send'); };
    const failed = await request();
    assert.equal(failed.status, 502);
    assert.equal((await failed.json()).success, false);
    assert.equal(failed.headers.get('set-cookie'), null);
    assert.deepEqual(state.logs, []);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
