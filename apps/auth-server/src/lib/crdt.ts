/**
 * Minimal last-write-wins map CRDT for preferences.
 *
 * Every field carries a Lamport-ish timestamp and a device id. Merging is
 * commutative, associative and idempotent, so devices can sync in any order
 * and offline edits converge to the same state. On a timestamp tie the larger
 * device id wins, which is arbitrary but deterministic on every replica.
 */

export interface LwwEntry {
  value: unknown;
  ts: number;
  device: string;
}

export type LwwMap = Record<string, LwwEntry>;

function isNewer(incoming: LwwEntry, current: LwwEntry | undefined): boolean {
  if (!current) return true;
  if (incoming.ts !== current.ts) return incoming.ts > current.ts;
  return incoming.device > current.device;
}

export function mergeLwwMap(
  local: LwwMap,
  remote: LwwMap,
): { merged: LwwMap; changed: string[] } {
  const merged: LwwMap = { ...local };
  const changed: string[] = [];
  for (const [field, incoming] of Object.entries(remote)) {
    if (!incoming || typeof incoming.ts !== 'number' || typeof incoming.device !== 'string') {
      continue;
    }
    if (isNewer(incoming, merged[field])) {
      merged[field] = { value: incoming.value, ts: incoming.ts, device: incoming.device };
      changed.push(field);
    }
  }
  return { merged, changed };
}

/** Read the current value of each field. */
export function valuesOf(map: LwwMap): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [field, entry] of Object.entries(map)) values[field] = entry.value;
  return values;
}
