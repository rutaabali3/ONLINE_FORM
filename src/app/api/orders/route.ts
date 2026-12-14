import { metric } from '@vercel/functions';
import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { getPublicRosterState } from '@/lib/orders';
import {
  checkRateLimit,
  getClientIp,
  jsonNoStore,
  rateLimitResponse,
  readBoundedJsonBody,
  verifySameOrigin,
} from '@/lib/security';
import { isPgUniqueViolation, shirtOrderInputSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const PUBLIC_ORDER_RATE_LIMIT = 10;
const PUBLIC_ORDER_WINDOW_MS = 15 * 60 * 1000;

interface InsertedPublicOrderRow {
  name: string;
  shirt_number: number;
  size: string;
  created_at: Date | string;
}

export async function GET() {
  try {
    const state = await getPublicRosterState();
    return jsonNoStore(state);
  } catch (error) {
    console.error('GET /api/orders failed:', error);
    return jsonNoStore(
      { error: 'Unable to load shirt orders right now.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();

  const originError = verifySameOrigin(request);
  if (originError) return originError;

  const ip = getClientIp(request);
  const rateLimit = checkRateLimit(
    `orders:post:${ip}`,
    PUBLIC_ORDER_RATE_LIMIT,
    PUBLIC_ORDER_WINDOW_MS
  );
  if (!rateLimit.allowed) {
    metric('shirt_orders.created', 1, { outcome: 'rate_limited' });
    return rateLimitResponse(
      rateLimit.retryAfterSeconds,
      'Too many submissions from this network. Please wait before trying again.'
    );
  }

  try {
    const bodyResult = await readBoundedJsonBody(request, 4096);
    if (!bodyResult.ok) return bodyResult.response;

    const parsed = shirtOrderInputSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Invalid shirt order details.';
      metric('shirt_orders.created', 1, { outcome: 'validation_error' });
      return jsonNoStore({ error: message }, { status: 400 });
    }

    const { name, shirtNumber, size } = parsed.data;
    const db = getDb();

    // Atomically enforce the submissions_open lock inside the INSERT statement.
    const insertResult = await db.execute(sql`
      INSERT INTO shirt_orders (name, shirt_number, size)
      SELECT v.name, v.shirt_number, v.size
      FROM (
        VALUES (
          CAST(${name} AS varchar(80)),
          CAST(${shirtNumber} AS integer),
          CAST(${size} AS varchar(8))
        )
      ) AS v(name, shirt_number, size)
      WHERE COALESCE(
        (SELECT submissions_open FROM roster_settings WHERE id = 1),
        true
      ) = true
      RETURNING name, shirt_number, size, created_at
    `);

    const rows = (insertResult.rows ?? []) as unknown as InsertedPublicOrderRow[];
    const createdRow = rows[0];

    if (!createdRow) {
      metric('shirt_orders.created', 1, { outcome: 'locked' });
      return jsonNoStore(
        { error: 'New submissions are currently locked by the admin.' },
        { status: 403 }
      );
    }

    const created = {
      name: createdRow.name,
      shirtNumber: Number(createdRow.shirt_number),
      size: createdRow.size,
      createdAt:
        createdRow.created_at instanceof Date
          ? createdRow.created_at
          : new Date(String(createdRow.created_at)),
    };

    metric('shirt_orders.created', 1, { outcome: 'success', size });
    return jsonNoStore({ order: created }, { status: 201 });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      metric('shirt_orders.created', 1, { outcome: 'duplicate' });
      return jsonNoStore(
        { error: 'That shirt number is already taken. Please pick another number.' },
        { status: 409 }
      );
    }
    console.error('POST /api/orders failed:', error);
    metric('shirt_orders.created', 1, { outcome: 'error' });
    return jsonNoStore(
      { error: 'Could not save your shirt order. Please try again.' },
      { status: 500 }
    );
  } finally {
    metric('shirt_orders.duration_ms', performance.now() - startedAt);
  }
}
