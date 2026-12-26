'use client';

/** Up to 10 recently remembered locations used as an optional MIRP factor. */

export interface RememberedLocation {
  id: string;
  label: string;
  /** Stable rounded signature used to derive the recovery hash. */
  signature: string;
  createdAt: string;
}

const STORAGE_KEY = 'm-id:location-history';
const MAX_LOCATIONS = 10;

function read(): RememberedLocation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RememberedLocation[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_LOCATIONS) : [];
  } catch {
    return [];
  }
}

function write(locations: RememberedLocation[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(locations.slice(0, MAX_LOCATIONS)));
}

export function listRememberedLocations(): RememberedLocation[] {
  return read();
}

/** Add a manually labelled location (most recent first, capped at 10). */
export function rememberLocation(label: string): RememberedLocation[] {
  const clean = label.trim().slice(0, 120);
  if (!clean) return read();
  const locations = read().filter((item) => item.label.toLowerCase() !== clean.toLowerCase());
  const next: RememberedLocation = {
    id: crypto.randomUUID(),
    label: clean,
    signature: `label:${clean.toLowerCase()}`,
    createdAt: new Date().toISOString(),
  };
  write([next, ...locations]);
  return [next, ...locations];
}

/** Read coarse device location and remember it without storing precise coordinates. */
export async function rememberCurrentLocation(label?: string): Promise<RememberedLocation[]> {
  if (!navigator.geolocation) throw new Error('Location is not available in this browser');
  const position = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 10_000,
      maximumAge: 10 * 60 * 1000,
    });
  });
  const lat = position.coords.latitude.toFixed(2);
  const lon = position.coords.longitude.toFixed(2);
  const signature = `geo:${lat}:${lon}`;
  const locations = read().filter((item) => item.signature !== signature);
  const next: RememberedLocation = {
    id: crypto.randomUUID(),
    label: label?.trim().slice(0, 120) || `Near ${lat}, ${lon}`,
    signature,
    createdAt: new Date().toISOString(),
  };
  write([next, ...locations]);
  return [next, ...locations];
}

export function removeRememberedLocation(id: string): RememberedLocation[] {
  const next = read().filter((item) => item.id !== id);
  write(next);
  return next;
}

/** Deterministic demo history so the recovery UI can be explored offline. */
export function seedDemoLocations(): RememberedLocation[] {
  if (read().length > 0) return read();
  const now = Date.now();
  const seeded = [
    { label: 'Home', signature: 'label:home' },
    { label: 'Office', signature: 'label:office' },
    { label: 'Parents’ house', signature: 'label:parents house' },
  ].map((item, index) => ({
    id: `demo-location-${index + 1}`,
    label: item.label,
    signature: item.signature,
    createdAt: new Date(now - index * 86_400_000).toISOString(),
  }));
  write(seeded);
  return seeded;
}
