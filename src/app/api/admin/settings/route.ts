import { getDb } from '@/db';
import { rosterSettings } from '@/db/schema';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { jsonNoStore, readBoundedJsonBody, verifySameOrigin } from '@/lib/security';
import { adminSettingsSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function PATCH(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  if (!(await isAdminAuthenticated())) {
    return jsonNoStore({ error: 'Unauthorized.' }, { status: 401 });
  }

  const bodyResult = await readBoundedJsonBody(request, 2048);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = adminSettingsSchema.safeParse(bodyResult.data);
  if (!parsed.success) {
    return jsonNoStore({ error: 'Invalid settings payload.' }, { status: 400 });
  }

  try {
    const db = getDb();
    const [updated] = await db
      .insert(rosterSettings)
      .values({
        id: 1,
        submissionsOpen: parsed.data.submissionsOpen,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: rosterSettings.id,
        set: {
          submissionsOpen: parsed.data.submissionsOpen,
          updatedAt: new Date(),
        },
      })
      .returning({ submissionsOpen: rosterSettings.submissionsOpen });

    return jsonNoStore({ submissionsOpen: updated.submissionsOpen });
  } catch (error) {
    console.error('Admin PATCH /api/admin/settings failed:', error);
    return jsonNoStore({ error: 'Failed to update settings.' }, { status: 500 });
  }
}
