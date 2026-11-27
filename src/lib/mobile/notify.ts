/**
 * Android notifications through the service worker.
 *
 * There is no push service here: notifications are delivered while the PWA is
 * running (foreground or backgrounded but alive). A closed app needs a push
 * provider or a native wrapper, which this phase does not add — the UI says so
 * instead of pretending otherwise.
 */

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export function notificationSupport(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) return 'unsupported';
  return Notification.permission;
}

export async function ensureNotificationPermission(): Promise<boolean> {
  if (typeof Notification === 'undefined') return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  const result = await Notification.requestPermission().catch(() => 'denied' as NotificationPermission);
  return result === 'granted';
}

const SEEN_KEY = 'edith.notified.v1';

function seen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function remember(id: string): void {
  const set = seen();
  set.add(id);
  localStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-200)));
}

/** Show a notification once per id; never throws into the UI. */
export async function notifyOnce(id: string, title: string, body: string, tag?: string): Promise<void> {
  if (Notification.permission !== 'granted') return;
  if (seen().has(id)) return;
  remember(id);
  try {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, {
      body,
      tag: tag ?? id,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      data: { url: '/m' },
    });
  } catch {
    /* notifications are advisory */
  }
}

export async function notifyAlert(kind: string, title: string, body: string): Promise<void> {
  await notifyOnce(`${kind}:${Date.now()}`, title, body, kind);
}
