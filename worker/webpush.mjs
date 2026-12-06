/**
 * Minimal Web Push (RFC 8030 + VAPID RFC 8292 + message encryption RFC 8291, aes128gcm)
 * on WebCrypto only, so it runs in a Cloudflare Worker without Node APIs.
 */
const te = new TextEncoder();

export const b64u = (buf) => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64u = (s) => {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

async function hkdf(salt, ikm, info, bytes) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, bytes * 8));
}

/** RFC 8291 §3: encrypt `plaintext` (Uint8Array) for a subscription's p256dh/auth. `opts` is for tests. */
export async function encrypt(p256dh, auth, plaintext, opts = {}) {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const uaKey = await crypto.subtle.importKey('raw', uaPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const as = opts.asKeyPair || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 0x10, 0]), new Uint8Array([asPub.length]), asPub, ct); // rs = 4096
}

let keyCache = { jwk: null, key: null };
async function signingKey(jwkJson) {
  if (keyCache.jwk !== jwkJson) {
    keyCache = { jwk: jwkJson, key: await crypto.subtle.importKey('jwk', JSON.parse(jwkJson), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
  }
  return keyCache.key;
}

/** RFC 8292 VAPID JWT for the push service at `endpoint`. */
export async function vapidJwt(endpoint, jwkJson, subject, now = Date.now()) {
  const h = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const c = b64u(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey(jwkJson), te.encode(`${h}.${c}`));
  return `${h}.${c}.${b64u(sig)}`; // WebCrypto already yields raw r||s, which is what JWS wants
}

/** Hosts we'll send to. Stops a client from pointing the server at arbitrary URLs. */
export function allowedEndpoint(endpoint, allowLocal) {
  let u; try { u = new URL(endpoint); } catch { return false; }
  if (allowLocal && u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
  if (u.protocol !== 'https:') return false;
  return ['.push.apple.com', 'fcm.googleapis.com', '.push.services.mozilla.com', '.notify.windows.com']
    .some((s) => (s.startsWith('.') ? u.hostname.endsWith(s) : u.hostname === s));
}

/** Send one notification. Resolves to the HTTP status (201 = queued; 404/410 = subscription is gone). */
export async function sendPush(sub, payload, env) {
  const body = await encrypt(sub.keys.p256dh, sub.keys.auth, te.encode(JSON.stringify(payload)));
  const jwt = await vapidJwt(sub.endpoint, env.VAPID_PRIVATE_JWK, env.VAPID_SUBJECT || 'https://branchesthreads.com/go');
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC}`,
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: '86400', Urgency: 'normal', ...(payload.room ? { Topic: String(payload.room) } : {}),
    },
    body,
  });
  return res.status;
}
