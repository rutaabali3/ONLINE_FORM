import { metric } from '@vercel/functions';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { shirtOrders } from '@/db/schema';
import { isAdminAuthenticated } from '@/lib/admin-auth';
import { jsonNoStore, readBoundedJsonBody, verifySameOrigin } from '@/lib/security';
import {
  adminOrderUpdateSchema,
  adminPaymentPatchSchema,
  isPgUniqueViolation,
} from '@/lib/validation';

export const dynamic = 'force-dynamic';

const MAX_PG_INT32 = 2_147_483_647;

function parseOrderId(rawId: string): number | null {
  if (!/^\d+$/.test(rawId)) return null;
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || id < 1 || id > MAX_PG_INT32) return null;
  return id;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  if (!(await isAdminAuthenticated())) {
    return jsonNoStore({ error: 'Unauthorized.' }, { status: 401 });
  }

  const { id: rawId } = await context.params;
  const orderId = parseOrderId(rawId);
  if (!orderId) {
    return jsonNoStore({ error: 'Invalid order ID.' }, { status: 400 });
  }

  try {
    const bodyResult = await readBoundedJsonBody(request, 4096);
    if (!bodyResult.ok) return bodyResult.response;

    const db = getDb();

    // Quick payment-only toggle when only `paid` is sent
    const paymentParsed = adminPaymentPatchSchema.safeParse(bodyResult.data);
    if (paymentParsed.success) {
      const [updated] = await db
        .update(shirtOrders)
        .set({
          paid: paymentParsed.data.paid,
          updatedAt: new Date(),
        })
        .where(eq(shirtOrders.id, orderId))
        .returning({
          id: shirtOrders.id,
          name: shirtOrders.name,
          shirtNumber: shirtOrders.shirtNumber,
          size: shirtOrders.size,
          paid: shirtOrders.paid,
          createdAt: shirtOrders.createdAt,
        });

      if (!updated) {
        return jsonNoStore({ error: 'Order not found.' }, { status: 404 });
      }

      metric('shirt_orders.admin_updated', 1, { outcome: 'payment_toggle' });
      return jsonNoStore({ order: updated });
    }

    const parsed = adminOrderUpdateSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Invalid shirt order details.';
      return jsonNoStore({ error: message }, { status: 400 });
    }

    const updateSet: {
      name: string;
      shirtNumber: number;
      size: string;
      paid?: boolean;
      updatedAt: Date;
    } = {
      name: parsed.data.name,
      shirtNumber: parsed.data.shirtNumber,
      size: parsed.data.size,
      updatedAt: new Date(),
    };

    if (parsed.data.paid !== undefined) {
      updateSet.paid = parsed.data.paid;
    }

    const [updated] = await db
      .update(shirtOrders)
      .set(updateSet)
      .where(eq(shirtOrders.id, orderId))
      .returning({
        id: shirtOrders.id,
        name: shirtOrders.name,
        shirtNumber: shirtOrders.shirtNumber,
        size: shirtOrders.size,
        paid: shirtOrders.paid,
        createdAt: shirtOrders.createdAt,
      });

    if (!updated) {
      return jsonNoStore({ error: 'Order not found.' }, { status: 404 });
    }

    metric('shirt_orders.admin_updated', 1, { outcome: 'success' });
    return jsonNoStore({ order: updated });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      metric('shirt_orders.admin_updated', 1, { outcome: 'duplicate' });
      return jsonNoStore(
        { error: 'That shirt number is already taken by another person.' },
        { status: 409 }
      );
    }
    console.error('Admin PATCH /api/admin/orders/[id] failed:', error);
    return jsonNoStore({ error: 'Failed to update order.' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const originError = verifySameOrigin(request);
  if (originError) return originError;

  if (!(await isAdminAuthenticated())) {
    return jsonNoStore({ error: 'Unauthorized.' }, { status: 401 });
  }

  const { id: rawId } = await context.params;
  const orderId = parseOrderId(rawId);
  if (!orderId) {
    return jsonNoStore({ error: 'Invalid order ID.' }, { status: 400 });
  }

  try {
    const db = getDb();
    const [deleted] = await db
      .delete(shirtOrders)
      .where(eq(shirtOrders.id, orderId))
      .returning({ id: shirtOrders.id });

    if (!deleted) {
      return jsonNoStore({ error: 'Order not found.' }, { status: 404 });
    }

    metric('shirt_orders.admin_deleted', 1, { outcome: 'success' });
    return jsonNoStore({ deletedId: deleted.id });
  } catch (error) {
    console.error('Admin DELETE /api/admin/orders/[id] failed:', error);
    return jsonNoStore({ error: 'Failed to delete order.' }, { status: 500 });
  }
}
