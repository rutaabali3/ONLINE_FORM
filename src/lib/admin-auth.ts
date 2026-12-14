import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';

export const ADMIN_COOKIE_NAME = 'shirt_roster_admin';
export const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours

const MIN_AUTH_SECRET_LENGTH = 32;
const MIN_ADMIN_PASSWORD_LENGTH = 12;
const MIN_ADMIN_PATH_LENGTH = 16;
const URL_SAFE_SLUG_RE = /^[A-Za-z0-9._~-]+$/;

// Per-process ephemeral key so safeCompare always compares fixed 32-byte HMAC digests.
const COMPARE_KEY = randomBytes(32);

function safeCompare(a: string, b: string): boolean {
  const macA = createHmac('sha256', COMPARE_KEY).update(a, 'utf8').digest();
  const macB = createHmac('sha256', COMPARE_KEY).update(b, 'utf8').digest();
  const equal = timingSafeEqual(macA, macB);
  return equal && Buffer.byteLength(a, 'utf8') === Buffer.byteLength(b, 'utf8');
}

function getConfiguredSecrets(): {
  adminPath: string;
  adminPassword: string;
  authSecret: string;
} | null {
  const adminPath = process.env.ADMIN_PATH?.trim() ?? '';
  const adminPassword = process.env.ADMIN_PASSWORD?.trim() ?? '';
  const authSecret = process.env.AUTH_SECRET?.trim() ?? '';

  if (
    adminPath.length < MIN_ADMIN_PATH_LENGTH ||
    !URL_SAFE_SLUG_RE.test(adminPath) ||
    adminPassword.length < MIN_ADMIN_PASSWORD_LENGTH ||
    authSecret.length < MIN_AUTH_SECRET_LENGTH
  ) {
    return null;
  }

  return { adminPath, adminPassword, authSecret };
}

export function isAdminConfigured(): boolean {
  return getConfiguredSecrets() !== null;
}

export function verifyAdminSlug(slug: string): boolean {
  const config = getConfiguredSecrets();
  if (!config || !slug) return false;
  return safeCompare(slug, config.adminPath);
}

export function verifyAdminPassword(password: string): boolean {
  const config = getConfiguredSecrets();
  if (!config || !password) return false;
  return safeCompare(password, config.adminPassword);
}

function signPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
}

function getCredentialsVersion(secret: string, adminPath: string, adminPassword: string): string {
  return createHmac('sha256', secret)
    .update(`${adminPath}\0${adminPassword}`, 'utf8')
    .digest('base64url')
    .slice(0, 16);
}

export function createAdminSessionToken(): string {
  const config = getConfiguredSecrets();
  if (!config) {
    throw new Error('Admin authentication environment variables are not properly configured.');
  }
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const ver = getCredentialsVersion(config.authSecret, config.adminPath, config.adminPassword);
  const payload = `admin.${exp}.${ver}`;
  const sig = signPayload(payload, config.authSecret);
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token: string | undefined): boolean {
  const config = getConfiguredSecrets();
  if (!config || !token || token.length > 256) return false;

  const parts = token.split('.');
  if (parts.length !== 4) return false;

  const [role, expStr, ver, sig] = parts;
  if (role !== 'admin' || !/^\d+$/.test(expStr)) return false;

  const exp = Number(expStr);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(exp) || exp < now || exp > now + SESSION_TTL_SECONDS + 5) {
    return false;
  }

  const expectedVer = getCredentialsVersion(
    config.authSecret,
    config.adminPath,
    config.adminPassword
  );
  if (!safeCompare(ver, expectedVer)) {
    return false;
  }

  const expectedSig = signPayload(`${role}.${expStr}.${ver}`, config.authSecret);
  return safeCompare(sig, expectedSig);
}

export async function isAdminAuthenticated(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return verifyAdminSessionToken(token);
}

export function getAdminCookieOptions() {
  return {
    name: ADMIN_COOKIE_NAME,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  };
}

export function getAdminCookieClearOptions() {
  return {
    ...getAdminCookieOptions(),
    value: '',
    maxAge: 0,
  };
}
