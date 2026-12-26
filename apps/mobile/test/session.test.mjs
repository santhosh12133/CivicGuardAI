import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { register } from 'node:module';

// The API client against a real HTTP server: when may the app send somebody
// back to the login screen? Only when the server says the session is over.

// AsyncStorage needs a phone. The client uses it for the server address only.
const storage = 'export default { getItem: async () => null, setItem: async () => {} };';
const hooks = `export const resolve = (name, context, next) => name === '@react-native-async-storage/async-storage'
  ? { url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(storage)}`)}, shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
globalThis.__DEV__ = false;
console.warn = () => {}; // the client logs lost connections

let answerRefresh;
let refreshes;
const server = http.createServer((req, res) => {
  const reply = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.url === '/api/auth/refresh') {
    refreshes += 1;
    return answerRefresh(reply, req);
  }
  if (req.headers.authorization === 'Bearer new') return req.url === '/broken' ? reply(500, { message: 'Internal server error' }) : reply(200, { ok: true });
  return reply(401, req.headers.authorization === 'Bearer revoked' ? { code: 'SESSION_ENDED' } : { code: 'TOKEN_EXPIRED' });
});

let client;
let signedOut;
let saved;
before(async () => {
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  process.env.EXPO_PUBLIC_API_URL = `http://127.0.0.1:${server.address().port}`;
  client = await import('../src/utils/api.js');
  client.setUnauthorizedHandler(() => { signedOut += 1; });
  client.setSessionHooks({ getRefreshToken: async () => 'refresh-1', onRenewed: async (data) => { saved = data; } });
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => {
  signedOut = 0;
  refreshes = 0;
  saved = null;
  client.setAuthToken('expired');
});

test('an expired session is renewed once, for all requests that wait', async () => {
  answerRefresh = (reply) => setTimeout(() => reply(200, { token: 'new', refreshToken: 'refresh-2' }), 30);
  const replies = await Promise.all([1, 2, 3].map(() => client.default.get('/api/issues')));
  assert.ok(replies.every((reply) => reply.data.ok));
  assert.equal(refreshes, 1);
  assert.equal(saved.refreshToken, 'refresh-2');
  assert.equal(signedOut, 0);
});

test('losing the connection during a renewal does not sign anybody out', async () => {
  answerRefresh = (_reply, req) => req.socket.destroy();
  await assert.rejects(client.default.get('/api/issues'), /Cannot connect|Connection error/);
  assert.equal(signedOut, 0);

  answerRefresh = (reply) => reply(200, { token: 'new', refreshToken: 'refresh-2' });
  assert.ok((await client.default.get('/api/issues')).data.ok, 'and the next try works');
});

test('a busy or restarting server does not sign anybody out either', async () => {
  for (const [status, words] of [[503, /unavailable/i], [429, /too many/i], [500, /server error/i]]) {
    answerRefresh = (reply) => reply(status, { message: status === 429 ? 'Too many requests' : 'Internal server error' });
    await assert.rejects(client.default.get('/api/issues'), words);
  }
  assert.equal(signedOut, 0);
});

test('a request that fails after a renewal shows its own error', async () => {
  answerRefresh = (reply) => reply(200, { token: 'new', refreshToken: 'refresh-2' });
  await assert.rejects(client.default.get('/broken'), /Internal server error/);
  assert.equal(signedOut, 0);
});

test('a session the server has ended leads to the login screen', async () => {
  answerRefresh = (reply) => reply(401, { code: 'REFRESH_FAILED' });
  await assert.rejects(client.default.get('/api/issues'), /session has expired/);
  assert.equal(signedOut, 1);

  client.setAuthToken('revoked');
  await assert.rejects(client.default.get('/api/issues'), /session has expired/);
  assert.equal(signedOut, 2);
});

test('signing out on all devices works after the access token has expired', async () => {
  answerRefresh = (reply) => reply(200, { token: 'new', refreshToken: 'refresh-2' });
  const { data } = await client.default.post('/api/auth/logout-all');
  assert.equal(data.ok, true);
  assert.equal(refreshes, 1);
});

test('a wrong password is not mistaken for an expired session', async () => {
  await assert.rejects(client.default.post('/api/auth/login', {}));
  assert.equal(refreshes, 0);
});
