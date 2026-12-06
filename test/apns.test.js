const test = require('node:test');
const assert = require('node:assert/strict');
let A, W; test.before(async () => { A = await import('../worker/apns.mjs'); W = await import('../worker/webpush.mjs'); });

async function makeEnv() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
  return { kp, env: { APNS_KEY: pem, APNS_KEY_ID: 'ABC123DEFG', APNS_TEAM_ID: 'TEAM123456', APNS_BUNDLE_ID: 'com.example.gotime' } };
}

test('provider token is a valid ES256 JWT with kid, iss and iat', async () => {
  const { kp, env } = await makeEnv();
  const jwt = await A.apnsJwt(env, 1_700_000_000_000);
  const [h, c, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'ABC123DEFG' });
  assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url')), { iss: 'TEAM123456', iat: 1_700_000_000 });
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, W.unb64u(s), new TextEncoder().encode(`${h}.${c}`)));
  assert.equal(await A.apnsJwt(env, 1_700_000_000_000 + 60_000), jwt, 'reused within 45 minutes');
  assert.notEqual(await A.apnsJwt(env, 1_700_000_000_000 + 50 * 60_000), jwt, 'refreshed after');
});

test('request has the right host, headers and payload', () => {
  const env = { APNS_BUNDLE_ID: 'com.example.gotime' };
  const tok = 'ab'.repeat(32);
  const prod = A.apnsRequest({ token: tok }, { title: 'Bo played D4', body: 'Your move.', room: 'ABCD' }, env, 'JWT');
  assert.equal(prod.url, `https://api.push.apple.com/3/device/${tok}`);
  assert.equal(prod.init.headers.authorization, 'bearer JWT');
  assert.equal(prod.init.headers['apns-topic'], 'com.example.gotime');
  assert.equal(prod.init.headers['apns-push-type'], 'alert');
  assert.equal(prod.init.headers['apns-collapse-id'], 'ABCD');
  assert.deepEqual(JSON.parse(prod.init.body), { aps: { alert: { title: 'Bo played D4', body: 'Your move.' }, sound: 'default', 'thread-id': 'ABCD' }, room: 'ABCD' });
  assert.match(A.apnsRequest({ token: tok, sandbox: true }, { title: 'x', body: 'y' }, env, 'J').url, /^https:\/\/api\.sandbox\.push\.apple\.com\//);
});

test('dead tokens are reported as gone, other failures are not', async () => {
  const { env } = await makeEnv();
  const reply = (status, reason) => async () => ({ ok: status === 200, status, json: async () => ({ reason }) });
  const dev = { token: 'cd'.repeat(32) };
  assert.deepEqual(await A.sendApns(dev, { title: 't', body: 'b' }, env, reply(200)), { status: 200, reason: '', gone: false });
  assert.equal((await A.sendApns(dev, {}, env, reply(410, 'Unregistered'))).gone, true);
  assert.equal((await A.sendApns(dev, {}, env, reply(400, 'BadDeviceToken'))).gone, true);
  assert.equal((await A.sendApns(dev, {}, env, reply(403, 'InvalidProviderToken'))).gone, false);
  assert.equal((await A.sendApns(dev, {}, env, reply(429, 'TooManyRequests'))).gone, false);
});

test('config and token validation', () => {
  assert.equal(A.apnsConfigured({}), false);
  assert.equal(A.apnsConfigured({ APNS_KEY: 'k', APNS_KEY_ID: 'i', APNS_TEAM_ID: 't', APNS_BUNDLE_ID: 'b' }), true);
  assert.ok(A.validApnsToken('ab'.repeat(32)));
  assert.ok(!A.validApnsToken('nothex'.repeat(8)));
  assert.ok(!A.validApnsToken(''));
  assert.ok(!A.validApnsToken(123));
});
