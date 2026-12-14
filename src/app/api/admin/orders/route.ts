import { metric } from '@vercel/functions';
import { getDb } from '@/db';
import { shirtOrders } from '@/db/schema';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { getAdminRosterState } from '@/lib/orders';
import { jsonNoStore, readBoundedJsonBody, verifySameOrigin } from '@/lib/security';
import { adminOrderInputSchema, isPgUniqueViolation } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAdminAuthenticated())) {
    return jsonNoStore({ error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const state = await getAdminRosterState();
    return jsonNoStore(state);
  } catch (error) {
    console.error('Admin GET /api/admin/orders failed:', error);
    return jsonNoStore({ error: 'Failed to load orders.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  if (!(await isAdminAuthenticated())) {
    return jsonNoStore({ error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const bodyResult = await readBoundedJsonBody(request, 4096);
    if (!bodyResult.ok) return bodyResult.response;

    const parsed = adminOrderInputSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Invalid shirt order details.';
      return jsonNoStore({ error: message }, { status: 400 });
    }

    const db = getDb();
    const [created] = await db
      .insert(shirtOrders)
      .values(parsed.data)
      .returning({
        id: shirtOrders.id,
        name: shirtOrders.name,
        shirtNumber: shirtOrders.shirtNumber,
        size: shirtOrders.size,
        paid: shirtOrders.paid,
        createdAt: shirtOrders.createdAt,
      });

    metric('shirt_orders.admin_created', 1, { outcome: 'success' });
    return jsonNoStore({ order: created }, { status: 201 });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      metric('shirt_orders.admin_created', 1, { outcome: 'duplicate' });
      return jsonNoStore(
        { error: 'That shirt number is already assigned to another entry.' },
        { status: 409 }
      );
    }
    console.error('Admin POST /api/admin/orders failed:', error);
    return jsonNoStore({ error: 'Failed to create entry.' }, { status: 500 });
  }
}
