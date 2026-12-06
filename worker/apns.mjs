/**
 * Apple Push Notification service (token-based auth) on WebCrypto only, so it runs in a Worker.
 * Needs: APNS_KEY (the .p8 contents, a secret), APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID.
 */
import { b64u } from './webpush.mjs';

const te = new TextEncoder();
let cache = { pem: null, key: null, jwt: null, at: 0 };

export const apnsConfigured = (env) => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_BUNDLE_ID);

/** A device token is hex; Apple has changed its length before, so accept a generous range. */
export const validApnsToken = (t) => typeof t === 'string' && /^[0-9a-fA-F]{32,200}$/.test(t);

async function importKey(pem) {
  if (cache.pem !== pem) {
    const der = Uint8Array.from(atob(pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
    cache = { pem, key: await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']), jwt: null, at: 0 };
  }
  return cache.key;
}

/** Provider token. Apple wants it refreshed no more than every 20 min and no less than every 60. */
export async function apnsJwt(env, now = Date.now()) {
  const key = await importKey(env.APNS_KEY);
  if (cache.jwt && now - cache.at < 45 * 60 * 1000) return cache.jwt;
  const h = b64u(te.encode(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID })));
  const c = b64u(te.encode(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: Math.floor(now / 1000) })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(`${h}.${c}`));
  cache.jwt = `${h}.${c}.${b64u(sig)}`; cache.at = now;
  return cache.jwt;
}

/** What goes over the wire for one notification. `room` lets the app open the right game when tapped. */
export function apnsRequest(device, payload, env, jwt) {
  const host = device.sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';
  const room = payload.room ? String(payload.room) : undefined;
  return {
    url: `https://${host}/3/device/${device.token}`,
    init: {
      method: 'POST',
      headers: {
        authorization: `bearer ${jwt}`,
        'apns-topic': env.APNS_BUNDLE_ID, 'apns-push-type': 'alert', 'apns-priority': '10',
        'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400),
        ...(room ? { 'apns-collapse-id': room } : {}),
      },
      body: JSON.stringify({
        aps: { alert: { title: payload.title, body: payload.body }, sound: 'default', ...(room ? { 'thread-id': room } : {}) },
        ...(room ? { room } : {}),
      }),
    },
  };
}

/** Resolves to { status, gone }. `gone` means the token is dead and should be forgotten. */
export async function sendApns(device, payload, env, fetchImpl = fetch) {
  const { url, init } = apnsRequest(device, payload, env, await apnsJwt(env));
  const res = await fetchImpl(url, init);
  let reason = '';
  if (!res.ok) { try { reason = (await res.json()).reason || ''; } catch {} }
  return { status: res.status, reason, gone: res.status === 410 || (res.status === 400 && reason === 'BadDeviceToken') };
}
