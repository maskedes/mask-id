import type { FastifyReply } from 'fastify';
import { config } from '../config.js';

interface CookieOptions {
  maxAge?: number;
  httpOnly?: boolean;
  sameSite?: 'lax' | 'none' | 'strict';
  path?: string;
}

export function setCookie(
  reply: FastifyReply,
  name: string,
  value: string,
  options: CookieOptions = {},
): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? '/'}`,
    `Max-Age=${options.maxAge ?? config.sessionTtlSeconds}`,
    options.httpOnly === false ? '' : 'HttpOnly',
    `SameSite=${options.sameSite ?? 'lax'}`,
    config.cookieSecure ? 'Secure' : '',
    config.cookieDomain ? `Domain=${config.cookieDomain}` : '',
  ].filter(Boolean);

  reply.header('Set-Cookie', parts.join('; '));
}

export function clearCookie(reply: FastifyReply, name: string): void {
  const parts = [
    `${name}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    `SameSite=${config.cookieSecure ? 'none' : 'lax'}`,
    config.cookieSecure ? 'Secure' : '',
    config.cookieDomain ? `Domain=${config.cookieDomain}` : '',
  ].filter(Boolean);
  reply.header('Set-Cookie', parts.join('; '));
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}
