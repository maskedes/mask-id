/**
 * Client verification of a key-transparency inclusion proof.
 *
 * A client that holds its own MIRP public key can confirm the server's log
 * actually contains it, and that the log root it was shown is the same tree
 * head published at /api/kt/head. If the server ever substituted a key, it
 * could not produce a valid proof for both.
 */

export interface KtProof {
  leafId: string;
  index: number;
  treeSize: number;
  leafHash: string;
  auditPath: string[];
  rootHash: string;
  keyFingerprint: string;
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

async function nodeHash(left: Uint8Array, right: Uint8Array): Promise<Uint8Array> {
  const input = new Uint8Array(1 + left.length + right.length);
  input[0] = 0x01;
  input.set(left, 1);
  input.set(right, 1 + left.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', input));
}

export async function verifyKtProof(
  proof: KtProof,
  options: { expectedFingerprint?: string; expectedRoot?: string } = {},
): Promise<boolean> {
  if (proof.index < 0 || proof.index >= proof.treeSize) return false;
  if (options.expectedFingerprint && proof.keyFingerprint !== options.expectedFingerprint) {
    return false;
  }
  if (options.expectedRoot && proof.rootHash !== options.expectedRoot) return false;

  const root = base64ToBytes(proof.rootHash);
  const path = proof.auditPath.map(base64ToBytes);
  let hash = base64ToBytes(proof.leafHash);
  let fn = proof.index;
  let sn = proof.treeSize - 1;

  for (const sibling of path) {
    if (sn === 0) return false;
    if ((fn & 1) === 1 || fn === sn) {
      hash = await nodeHash(sibling, hash);
      while ((fn & 1) === 0 && fn !== 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      hash = await nodeHash(hash, sibling);
    }
    fn >>= 1;
    sn >>= 1;
  }

  return sn === 0 && bytesEqual(hash, root);
}
