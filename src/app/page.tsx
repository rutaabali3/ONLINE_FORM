import { PublicRosterClient, type OrderRecord } from '@/components/PublicRosterClient';
import { getPublicRosterState } from '@/lib/orders';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  let orders: OrderRecord[] = [];
  let submissionsOpen = true;

  try {
    const state = await getPublicRosterState();
    orders = state.orders.map((o) => ({
      name: o.name,
      shirtNumber: o.shirtNumber,
      size: o.size,
      createdAt: o.createdAt.toISOString(),
    }));
    submissionsOpen = state.submissionsOpen;
  } catch (error) {
    console.error('HomePage initial DB load error:', error);
  }

  return (
    <main className="min-h-screen">
      <PublicRosterClient
        initialOrders={orders}
        initialSubmissionsOpen={submissionsOpen}
      />
    </main>
  );
}
