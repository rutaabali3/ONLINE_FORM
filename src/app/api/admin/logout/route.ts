import { getAdminCookieClearOptions } from '@/lib/admin-auth';
import { jsonNoStore, verifySameOrigin } from '@/lib/security';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const response = jsonNoStore({ ok: true });
  response.cookies.set(getAdminCookieClearOptions());
  return response;
}
