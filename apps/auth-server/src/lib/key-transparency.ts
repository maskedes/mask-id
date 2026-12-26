import { createHash } from 'node:crypto';
import { transaction } from '../db.js';

/**
 * RFC 6962-style Merkle tree for key transparency.
 *
 * Every MIRP public key is appended as a leaf. The root over all leaves is a
 * commitment the server publishes; a client holding an inclusion proof can
 * check that its key is in that tree. If the server ever served a different key
 * for the same account, it could not produce a consistent proof for both.
 */

const LEAF_PREFIX = Buffer.from([0]);
const NODE_PREFIX = Buffer.from([1]);
const TREE_LOCK = 724001;

export function sha256(data: Buffer | string): Buffer {
  return createHash('sha256').update(data).digest();
}

export function merkleLeaf(data: Buffer | string): Buffer {
  return sha256(Buffer.concat([LEAF_PREFIX, Buffer.from(data)]));
}

export function merkleNode(left: Buffer, right: Buffer): Buffer {
  return sha256(Buffer.concat([NODE_PREFIX, left, right]));
}

/** Largest power of two strictly smaller than n (n >= 2). */
function splitPoint(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

export function merkleRoot(leaves: readonly Buffer[]): Buffer {
  if (leaves.length === 0) return sha256(Buffer.alloc(0));
  if (leaves.length === 1) return leaves[0]!;
  const split = splitPoint(leaves.length);
  return merkleNode(
    merkleRoot(leaves.slice(0, split)),
    merkleRoot(leaves.slice(split)),
  );
}

/** Audit path proving that leaves[index] is in the tree of `leaves`. */
export function merkleAuditPath(leaves: readonly Buffer[], index: number): Buffer[] {
  if (leaves.length <= 1) return [];
  if (index < 0 || index >= leaves.length) throw new Error('leaf index out of range');
  const split = splitPoint(leaves.length);
  if (index < split) {
    return [
      ...merkleAuditPath(leaves.slice(0, split), index),
      merkleRoot(leaves.slice(split)),
    ];
  }
  return [
    ...merkleAuditPath(leaves.slice(split), index - split),
    merkleRoot(leaves.slice(0, split)),
  ];
}

/** RFC 6962 section 2.1.1 inclusion verification. */
export function verifyInclusion(
  leaf: Buffer,
  index: number,
  treeSize: number,
  auditPath: readonly Buffer[],
  root: Buffer,
): boolean {
  if (index >= treeSize || treeSize <= 0) return false;
  let fn = index;
  let sn = treeSize - 1;
  let hash = leaf;
  for (const sibling of auditPath) {
    if (sn === 0) return false;
    if ((fn & 1) === 1 || fn === sn) {
      hash = merkleNode(sibling, hash);
      while ((fn & 1) === 0 && fn !== 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      hash = merkleNode(hash, sibling);
    }
    fn >>= 1;
    sn >>= 1;
  }
  return sn === 0 && hash.equals(root);
}

/** Stable JSON so the same JWK always hashes to the same fingerprint. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

export function keyFingerprint(publicJwk: unknown): string {
  return sha256(Buffer.from(canonicalJson(publicJwk))).toString('hex');
}

export interface AppendedKey {
  leafId: string;
  index: number;
  treeSize: number;
  rootHash: Buffer;
  leafHash: Buffer;
  fingerprint: string;
}

/**
 * Append a public key to the log and publish a new tree head. Serialized with an
 * advisory lock so concurrent appends cannot fork the tree.
 */
export async function appendKeyTransparency(input: {
  userId: string;
  publicJwk: unknown;
  purpose?: string;
}): Promise<AppendedKey> {
  const purpose = input.purpose ?? 'mirp-identity';
  const fingerprint = keyFingerprint(input.publicJwk);
  const leafHash = merkleLeaf(`${purpose}:${fingerprint}`);

  return transaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [TREE_LOCK]);
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO kt_leaves (user_id, purpose, public_key, key_fingerprint, leaf_hash)
       VALUES ($1, $2, $3::jsonb, $4, $5)
       RETURNING id`,
      [input.userId, purpose, JSON.stringify(input.publicJwk), fingerprint, leafHash],
    );
    const leafId = inserted.rows[0]!.id;

    const all = await client.query<{ id: string; leaf_hash: Buffer }>(
      'SELECT id, leaf_hash FROM kt_leaves ORDER BY id',
    );
    const leaves = all.rows.map((row) => Buffer.from(row.leaf_hash));
    const root = merkleRoot(leaves);
    const treeSize = leaves.length;
    const index = all.rows.findIndex((row) => String(row.id) === String(leafId));

    await client.query(
      `INSERT INTO kt_heads (tree_size, root_hash) VALUES ($1, $2)
       ON CONFLICT (tree_size) DO NOTHING`,
      [treeSize, root],
    );

    return { leafId, index, treeSize, rootHash: root, leafHash, fingerprint };
  });
}
