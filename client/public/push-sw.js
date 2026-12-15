// Push handlers, pulled into the generated service worker via workbox `importScripts`.
// Plain JS on purpose: it is copied as-is from public/, never bundled.
//
// Push payload (server): { type: 'joined', roomId, name }. Anything else is ignored.
//
// Visibility rule: skip the notification when a *visible* window is already on /r/<roomId>
// (the in-app UI has changed already). Chrome subscribes with userVisibleOnly: true, which
// promises a notification for every push; if a push is handled without one, Chrome shows its
// own generic "This site has been updated in the background" notification instead (it tolerates
// only an occasional silent push before doing so). Skipping only happens when the user is
// looking at that room, so that's rare; the server also sends only on real arrivals.
/* global self, clients */

function roomPath(roomId) {
  return '/r/' + encodeURIComponent(roomId);
}

function isRoomClient(client, roomId) {
  try {
    return new URL(client.url).pathname === roomPath(roomId);
  } catch {
    return false;
  }
}

function parsePayload(event) {
  if (!event.data) return null;
  let data;
  try {
    data = event.data.json();
  } catch {
    return null;
  }
  if (!data || data.type !== 'joined') return null;
  if (typeof data.roomId !== 'string' || !data.roomId) return null;
  if (typeof data.name !== 'string' || !data.name) return null;
  return { roomId: data.roomId, name: data.name };
}

self.addEventListener('push', (event) => {
  const payload = parsePayload(event);
  if (!payload) return;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const watching = windows.some(
        (w) => w.visibilityState === 'visible' && isRoomClient(w, payload.roomId),
      );
      if (watching) return undefined;
      return self.registration.showNotification('ClearConnect', {
        body: payload.name + ' joined the call',
        tag: 'joined-' + payload.roomId,
        renotify: true,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        data: { roomId: payload.roomId },
      });
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const roomId = event.notification.data && event.notification.data.roomId;
  if (typeof roomId !== 'string' || !roomId) return;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const existing = windows.find((w) => isRoomClient(w, roomId));
      if (existing) return existing.focus();
      return clients.openWindow(roomPath(roomId));
    }),
  );
});
