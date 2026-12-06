const test = require('node:test');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');
let W; test.before(async () => { W = await import('../worker/webpush.mjs'); });

// RFC 8291 §5 worked example (aes128gcm).
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

test('encryption reproduces the RFC 8291 example byte for byte', async () => {
  const pub = W.unb64u(RFC.asPublic);
  const jwk = { kty: 'EC', crv: 'P-256', d: RFC.asPrivate, x: W.b64u(pub.slice(1, 33)), y: W.b64u(pub.slice(33, 65)) };
  const asKeyPair = {
    privateKey: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
    publicKey: await crypto.subtle.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, true, []),
  };
  const out = await W.encrypt(RFC.uaPublic, RFC.auth, new TextEncoder().encode(RFC.plaintext), { asKeyPair, salt: W.unb64u(RFC.salt) });
  assert.equal(W.b64u(out), RFC.body);
});

test('a fresh encryption round-trips through an independent node:crypto decryptor', async () => {
  const ua = nodeCrypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  const msg = JSON.stringify({ title: 'Bo played D4', body: 'Your move', room: 'ABCD' });
  const body = Buffer.from(await W.encrypt(W.b64u(ua.getPublicKey()), W.b64u(auth), new TextEncoder().encode(msg)));
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPub);
  const ikm = Buffer.from(nodeCrypto.hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16));
  const nonce = Buffer.from(nodeCrypto.hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12));
  const d = nodeCrypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2);
  assert.equal(plain.subarray(0, plain.length - 1).toString(), msg);
});

test('VAPID JWT is a valid ES256 signature with the right claims', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', kp.privateKey));
  const jwt = await W.vapidJwt('https://web.push.apple.com/abc', jwk, 'https://example.test', 1_700_000_000_000);
  const [h, c, s] = jwt.split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.deepEqual(claims, { aud: 'https://web.push.apple.com', exp: 1_700_000_000 + 43200, sub: 'https://example.test' });
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'ES256');
  assert.equal(W.unb64u(s).length, 64);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, W.unb64u(s), new TextEncoder().encode(`${h}.${c}`)));
});

test('endpoint allow-list', () => {
  assert.ok(W.allowedEndpoint('https://web.push.apple.com/x'));
  assert.ok(W.allowedEndpoint('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(W.allowedEndpoint('https://updates.push.services.mozilla.com/x'));
  assert.ok(!W.allowedEndpoint('https://evil.example/x'));
  assert.ok(!W.allowedEndpoint('https://web.push.apple.com.evil.example/x'));
  assert.ok(!W.allowedEndpoint('http://localhost:9/x'));
  assert.ok(W.allowedEndpoint('http://localhost:9/x', true));
});
