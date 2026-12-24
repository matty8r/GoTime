// Shows "your move" / chat notifications sent by the server (Web Push) and opens the right game on tap.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  // iOS requires every push to show a notification, so always do.
  e.waitUntil(self.registration.showNotification(d.title || 'BackgammonTime', {
    body: d.body || '', tag: d.room || 'backgammontime', renotify: true,
    icon: 'icon-180.png', badge: 'icon-180.png', data: { room: d.room || null },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const room = e.notification.data && e.notification.data.room;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of wins) {
      if ('focus' in c) { await c.focus(); if (room) c.postMessage({ t: 'open', room }); return; }
    }
    await self.clients.openWindow(room ? `./?r=${room}` : './');
  })());
});
