import {
  createAdminSessionToken,
  getAdminCookieOptions,
  isAdminConfigured,
  verifyAdminPassword,
  verifyAdminSlug,
} from '@/lib/admin-auth';
import {
  checkRateLimit,
  getClientIp,
  jsonNoStore,
  rateLimitResponse,
  readBoundedJsonBody,
  verifySameOrigin,
} from '@/lib/security';
import { adminLoginSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const LOGIN_IP_LIMIT = 5;
const LOGIN_GLOBAL_LIMIT = 30;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  if (!isAdminConfigured()) {
    return jsonNoStore(
      { error: 'Admin access is not configured on the server.' },
      { status: 503 }
    );
  }

  const ip = getClientIp(request);
  const ipRateLimit = checkRateLimit(
    `admin:login:ip:${ip}`,
    LOGIN_IP_LIMIT,
    LOGIN_WINDOW_MS
  );
  if (!ipRateLimit.allowed) {
    return rateLimitResponse(ipRateLimit.retryAfterSeconds);
  }

  const globalRateLimit = checkRateLimit(
    'admin:login:global',
    LOGIN_GLOBAL_LIMIT,
    LOGIN_WINDOW_MS
  );
  if (!globalRateLimit.allowed) {
    return rateLimitResponse(globalRateLimit.retryAfterSeconds);
  }

  const bodyResult = await readBoundedJsonBody(request, 2048);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = adminLoginSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonNoStore({ error: 'Invalid credentials.' }, { status: 401 });
  }

  const slugOk = verifyAdminSlug(parsed.data.slug);
  const passwordOk = verifyAdminPassword(parsed.data.password);
  if (!slugOk || !passwordOk) {
    return jsonNoStore({ error: 'Invalid credentials.' }, { status: 401 });
  }

  const token = createAdminSessionToken();
  const response = jsonNoStore({ ok: true });
  response.cookies.set({
    ...getAdminCookieOptions(),
    value: token,
  });
  return response;
}
