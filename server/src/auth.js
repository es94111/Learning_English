import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const PASSWORD_PREFIX = 'scrypt-v1';

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isValidEmail(value) {
  return (
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) {
    return '密碼需為 10–128 個字元';
  }
  return null;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, 64);
  return `${PASSWORD_PREFIX}$${salt.toString('base64url')}$${Buffer.from(
    derived,
  ).toString('base64url')}`;
}

export async function verifyPassword(password, encoded) {
  const [prefix, saltText, digestText] = String(encoded).split('$');
  if (prefix !== PASSWORD_PREFIX || !saltText || !digestText) return false;
  try {
    const expected = Buffer.from(digestText, 'base64url');
    const actual = Buffer.from(
      await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length),
    );
    return (
      actual.length === expected.length &&
      timingSafeEqual(actual, expected)
    );
  } catch {
    return false;
  }
}

export function secureEqual(actual, expected) {
  const actualBytes = Buffer.from(String(actual));
  const expectedBytes = Buffer.from(String(expected));
  const length = Math.max(actualBytes.length, expectedBytes.length);
  const left = Buffer.alloc(length);
  const right = Buffer.alloc(length);
  actualBytes.copy(left);
  expectedBytes.copy(right);
  return timingSafeEqual(left, right) && actualBytes.length === expectedBytes.length;
}

export function createOpaqueToken() {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function createId() {
  return randomUUID();
}

export function parseCookies(cookieHeader) {
  if (typeof cookieHeader !== 'string') return {};
  return Object.fromEntries(
    cookieHeader
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const index = part.indexOf('=');
        if (index < 0) return [part, ''];
        return [
          decodeURIComponent(part.slice(0, index)),
          decodeURIComponent(part.slice(index + 1)),
        ];
      }),
  );
}

export function bearerToken(request) {
  const authorization = request.headers.authorization;
  if (typeof authorization !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);
  return match?.[1] || null;
}

export function adminCookie(token, request, maxAgeSeconds) {
  const secure = request.protocol === 'https' ? '; Secure' : '';
  return [
    `recallloop_admin_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`,
    secure,
  ]
    .filter(Boolean)
    .join('; ');
}

export function clearAdminCookie(request) {
  return adminCookie('', request, 0);
}

export function isSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.host;
  } catch {
    return false;
  }
}

