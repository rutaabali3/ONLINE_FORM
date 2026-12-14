import { asc, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { rosterSettings, shirtOrders } from '@/db/schema';

export interface PublicShirtOrder {
  name: string;
  shirtNumber: number;
  size: string;
  createdAt: Date;
}

export interface AdminShirtOrder extends PublicShirtOrder {
  id: number;
  paid: boolean;
}

export async function getPublicRosterState(): Promise<{
  orders: PublicShirtOrder[];
  submissionsOpen: boolean;
}> {
  const db = getDb();
  const [orders, settingsRows] = await Promise.all([
    db
      .select({
        name: shirtOrders.name,
        shirtNumber: shirtOrders.shirtNumber,
        size: shirtOrders.size,
        createdAt: shirtOrders.createdAt,
      })
      .from(shirtOrders)
      .orderBy(asc(shirtOrders.shirtNumber), asc(shirtOrders.id)),
    db.select().from(rosterSettings).where(eq(rosterSettings.id, 1)).limit(1),
  ]);

  const submissionsOpen = settingsRows[0]?.submissionsOpen ?? true;
  return { orders, submissionsOpen };
}

export async function getAdminRosterState(): Promise<{
  orders: AdminShirtOrder[];
  submissionsOpen: boolean;
}> {
  const db = getDb();
  const [orders, settingsRows] = await Promise.all([
    db
      .select({
        id: shirtOrders.id,
        name: shirtOrders.name,
        shirtNumber: shirtOrders.shirtNumber,
        size: shirtOrders.size,
        paid: shirtOrders.paid,
        createdAt: shirtOrders.createdAt,
      })
      .from(shirtOrders)
      .orderBy(asc(shirtOrders.shirtNumber), asc(shirtOrders.id)),
    db.select().from(rosterSettings).where(eq(rosterSettings.id, 1)).limit(1),
  ]);

  const submissionsOpen = settingsRows[0]?.submissionsOpen ?? true;
  return { orders, submissionsOpen };
}
