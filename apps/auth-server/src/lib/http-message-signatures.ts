import { createHash, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { importJWK, type JWK, type KeyLike } from 'jose';

/**
 * HTTP Message Signatures (RFC 9421), covering the components GNAP uses.
 *
 * A request is signed by covering fields such as @method, @target-uri and
 * content-digest, then sending the Signature-Input and Signature headers. The
 * server rebuilds the exact same signature base and verifies it with the
 * client's public key.
 */

const SUPPORTED_COMPONENTS = new Set([
  '@method',
  '@target-uri',
  '@path',
  '@authority',
  'content-digest',
  'content-type',
]);

export interface SignatureParams {
  components: string[];
  created?: number;
  expires?: number;
  keyid?: string;
  nonce?: string;
  tag?: string;
  alg?: string;
}

export interface RequestLike {
  method: string;
  url: string;
  body?: Buffer;
  headers: Record<string, string | undefined>;
}

export function contentDigest(body: Buffer | string): string {
  return `sha-256=:${createHash('sha256').update(body).digest('base64')}:`;
}

export function signatureParamsString(params: SignatureParams): string {
  return [
    `(${params.components.map((component) => `"${component}"`).join(' ')})`,
    params.created !== undefined ? `created=${params.created}` : '',
    params.expires !== undefined ? `expires=${params.expires}` : '',
    params.keyid ? `keyid="${params.keyid}"` : '',
    params.nonce ? `nonce="${params.nonce}"` : '',
    params.tag ? `tag="${params.tag}"` : '',
    params.alg ? `alg="${params.alg}"` : '',
  ]
    .filter(Boolean)
    .join(';');
}

export function formatSignatureInput(label: string, params: SignatureParams): string {
  return `${label}=${signatureParamsString(params)}`;
}

export function parseSignatureInput(value: string): { label: string; params: SignatureParams } {
  const match = /^([A-Za-z0-9_-]+)=\((.*?)\)(.*)$/.exec(value.trim());
  if (!match) throw new Error('Malformed Signature-Input');
  const label = match[1]!;
  const components = [...match[2]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  const params: SignatureParams = { components };
  for (const part of match[3]!.split(';')) {
    const [key, ...rest] = part.split('=');
    if (!key) continue;
    const raw = rest.join('=').replace(/^"|"$/g, '');
    if (key === 'created') params.created = Number(raw);
    else if (key === 'expires') params.expires = Number(raw);
    else if (key === 'keyid') params.keyid = raw;
    else if (key === 'nonce') params.nonce = raw;
    else if (key === 'tag') params.tag = raw;
    else if (key === 'alg') params.alg = raw;
  }
  return { label, params };
}

function componentValues(request: RequestLike): Record<string, string> {
  const url = new URL(request.url);
  return {
    '@method': request.method.toUpperCase(),
    '@target-uri': request.url,
    '@path': url.pathname,
    '@authority': url.host,
    'content-digest': request.headers['content-digest'] ?? '',
    'content-type': request.headers['content-type'] ?? '',
  };
}

export function signatureBase(params: SignatureParams, values: Record<string, string>): string {
  const lines: string[] = [];
  for (const component of params.components) {
    const value = values[component];
    if (value === undefined) throw new Error(`Missing covered component: ${component}`);
    lines.push(`"${component}": ${value.trim()}`);
  }
  lines.push(`"@signature-params": ${signatureParamsString(params)}`);
  return lines.join('\n');
}

function algorithmFor(alg: string): { hash: 'sha256' | null; dsaEncoding?: 'ieee-p1363' } {
  if (alg === 'EdDSA') return { hash: null };
  if (alg.startsWith('ES')) return { hash: 'sha256', dsaEncoding: 'ieee-p1363' };
  return { hash: 'sha256' };
}

export async function signRequest(options: {
  request: RequestLike;
  privateKey: KeyLike;
  params: SignatureParams;
  label?: string;
}): Promise<{ 'signature-input': string; signature: string; 'content-digest'?: string }> {
  const { request, params } = options;
  const alg = params.alg ?? 'ES256';
  const headers = { ...request.headers };

  if (params.components.includes('content-digest') && !headers['content-digest']) {
    headers['content-digest'] = contentDigest(request.body ?? Buffer.alloc(0));
  }

  const base = signatureBase(params, componentValues({ ...request, headers }));
  const { hash, dsaEncoding } = algorithmFor(alg);
  const keyInput = dsaEncoding ? { key: options.privateKey, dsaEncoding } : options.privateKey;
  const signature = cryptoSign(hash, Buffer.from(base), keyInput as never);

  return {
    'signature-input': formatSignatureInput(options.label ?? 'sig1', params),
    signature: `${options.label ?? 'sig1'}=:${signature.toString('base64')}:`,
    ...(headers['content-digest'] ? { 'content-digest': headers['content-digest'] } : {}),
  };
}

export async function verifyRequestSignature(options: {
  request: RequestLike;
  publicJwk: JWK;
  maxAgeSeconds?: number;
}): Promise<{ keyid?: string; tag?: string }> {
  const { request } = options;
  const input = request.headers['signature-input'];
  const signature = request.headers['signature'];
  if (!input || !signature) throw new Error('Missing signature headers');

  const { label, params } = parseSignatureInput(input);
  if (params.tag !== 'gnap') throw new Error('Signature tag must be "gnap"');
  for (const component of params.components) {
    if (!SUPPORTED_COMPONENTS.has(component)) {
      throw new Error(`Unsupported covered component: ${component}`);
    }
  }

  const now = Math.floor(Date.now() / 1000);
  const maxAge = options.maxAgeSeconds ?? 300;
  if (params.created === undefined || Math.abs(now - params.created) > maxAge) {
    throw new Error('Signature is not fresh');
  }
  if (params.expires !== undefined && params.expires < now) {
    throw new Error('Signature expired');
  }

  if (request.headers['content-digest']) {
    if (request.headers['content-digest'] !== contentDigest(request.body ?? Buffer.alloc(0))) {
      throw new Error('Content digest does not match the body');
    }
  }

  const base = signatureBase(params, componentValues(request));
  const match = new RegExp(`${label}=:([^:]+):`).exec(signature);
  if (!match) throw new Error('Malformed Signature header');
  const signatureBytes = Buffer.from(match[1]!, 'base64');

  const alg = params.alg ?? 'ES256';
  const key = (await importJWK(options.publicJwk, alg)) as KeyLike;
  const { hash, dsaEncoding } = algorithmFor(alg);
  const keyInput = dsaEncoding ? { key, dsaEncoding } : key;
  const ok = cryptoVerify(hash, Buffer.from(base), keyInput as never, signatureBytes);
  if (!ok) throw new Error('Signature verification failed');

  return { keyid: params.keyid, tag: params.tag };
}
