/* SuperFast Service Worker: displays notifications in the phone header/shade */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const payload = event.data;
  if (!payload || payload.type !== 'SHOW_NOTIFICATION') return;

  const title = String(payload.title || 'SuperFast');
  const options = {
    body: String(payload.body || ''),
    icon: payload.icon || '/icon.svg',
    badge: payload.badge || '/icon.svg',
    tag: payload.tag || `sf-${Date.now()}`,
    renotify: true,
    vibrate: Array.isArray(payload.vibrate) ? payload.vibrate : [200, 100, 200],
    requireInteraction: Boolean(payload.requireInteraction),
    silent: false,
    data: payload.data || { url: '/' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'SuperFast', body: event.data ? event.data.text() : '' };
  }
  const title = String(data.title || 'SuperFast');
  const options = {
    body: String(data.body || ''),
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag: data.tag || `sf-push-${Date.now()}`,
    renotify: true,
    vibrate: [220, 100, 220, 100, 260],
    silent: false,
    data: data.data || { url: '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.notifType === 'order_request' ? '/rider' : (data.url || '/');

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({
            type: 'NOTIFICATION_CLICK',
            orderId: data.orderId || '',
            notifType: data.notifType || '',
          });
          return undefined;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
