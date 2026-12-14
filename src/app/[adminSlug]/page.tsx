import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AdminLoginClient } from '@/components/AdminLoginClient';
import { AdminRosterClient, type AdminOrderRecord } from '@/components/AdminRosterClient';
import {
  isAdminAuthenticated,
  isAdminConfigured,
  verifyAdminSlug,
} from '@/lib/admin-auth';
import { getAdminRosterState } from '@/lib/orders';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default async function SecretAdminPage({
  params,
}: {
  params: Promise<{ adminSlug: string }>;
}) {
  const { adminSlug } = await params;

  if (!isAdminConfigured() || !verifyAdminSlug(adminSlug)) {
    notFound();
  }

  const authenticated = await isAdminAuthenticated();
  if (!authenticated) {
    return (
      <main className="min-h-screen">
        <AdminLoginClient slug={adminSlug} />
      </main>
    );
  }

  let orders: AdminOrderRecord[] = [];
  let submissionsOpen = true;
  let initialError: string | null = null;

  try {
    const state = await getAdminRosterState();
    orders = state.orders.map((o) => ({
      id: o.id,
      name: o.name,
      shirtNumber: o.shirtNumber,
      size: o.size,
      paid: o.paid,
      createdAt: o.createdAt.toISOString(),
    }));
    submissionsOpen = state.submissionsOpen;
  } catch (error) {
    console.error('SecretAdminPage initial DB load error:', error);
    initialError = 'Unable to load admin roster data right now. Please refresh to try again.';
  }

  return (
    <main className="min-h-screen">
      <AdminRosterClient
        initialOrders={orders}
        initialSubmissionsOpen={submissionsOpen}
        initialError={initialError}
      />
    </main>
  );
}
