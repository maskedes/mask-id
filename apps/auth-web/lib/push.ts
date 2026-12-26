/** Browser helpers for Web Push: register the service worker and subscribe. */

function urlBase64ToUint8Array(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function enablePushNotifications(): Promise<'enabled' | 'denied'> {
  if (!pushSupported()) throw new Error('This browser does not support push notifications.');

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  const registration = await navigator.serviceWorker.register('/push-sw.js');
  await navigator.serviceWorker.ready;

  const keyResponse = await fetch('/api/push/public-key', { credentials: 'same-origin' });
  if (!keyResponse.ok) throw new Error('Sign in to enable notifications.');
  const { publicKey } = (await keyResponse.json()) as { publicKey: string };

  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    }));

  const payload = subscription.toJSON();
  const response = await fetch('/api/push/subscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: payload.endpoint, keys: payload.keys }),
  });
  if (!response.ok) throw new Error('Could not save this device for notifications.');
  return 'enabled';
}

export async function sendTestPush(): Promise<{ sent: number; failed: number }> {
  const response = await fetch('/api/push/test', {
    method: 'POST',
    credentials: 'same-origin',
  });
  if (!response.ok) throw new Error('Could not send the test notification.');
  return (await response.json()) as { sent: number; failed: number };
}
