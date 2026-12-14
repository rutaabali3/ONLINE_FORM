'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  Download,
  Edit3,
  Lock,
  LogOut,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { parseStrictShirtNumber, type OrderRecord } from './PublicRosterClient';
import { MAX_SHIRT_NUMBER, MIN_SHIRT_NUMBER, SHIRT_SIZES, type ShirtSize } from '@/lib/validation';

export interface AdminOrderRecord extends OrderRecord {
  id: number;
  paid: boolean;
}

interface AdminRosterClientProps {
  initialOrders: AdminOrderRecord[];
  initialSubmissionsOpen: boolean;
  initialError?: string | null;
}

type PaymentFilter = 'ALL' | 'PAID' | 'UNPAID';

type AdminFetchResult<T> =
  | { ok: true; data: T }
  | { ok: false; unauthorized: true }
  | { ok: false; unauthorized: false; error: string };

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and RFC-4180 quotes a CSV cell.
 */
export function sanitizeCsvCell(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  const neutralized = /^[\t\r\n ]*[=+\-@\t\r]/.test(normalized) ? `'${normalized}` : normalized;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

/**
 * Serializes admin roster orders into a formula-safe CSV string.
 */
export function buildOrdersCsv(rows: AdminOrderRecord[]): string {
  const header = ['Row', 'Name on Shirt', 'Number', 'Size', 'Payment', 'Created At'].map(
    sanitizeCsvCell
  );
  const body = rows.map((o, idx) =>
    [
      String(idx + 1),
      o.name,
      String(o.shirtNumber).padStart(2, '0'),
      o.size,
      o.paid ? 'Paid' : 'Unpaid',
      new Date(o.createdAt).toISOString(),
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );
  return [header.join(','), ...body].join('\n');
}

export function AdminRosterClient({
  initialOrders,
  initialSubmissionsOpen,
  initialError = null,
}: AdminRosterClientProps) {
  const router = useRouter();

  const [orders, setOrders] = useState<AdminOrderRecord[]>(initialOrders);
  const [submissionsOpen, setSubmissionsOpen] = useState(initialSubmissionsOpen);
  const [statusError, setStatusError] = useState<string | null>(initialError);
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('ALL');
  const [togglingLock, setTogglingLock] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editNumber, setEditNumber] = useState('');
  const [editSize, setEditSize] = useState<ShirtSize>('XL');
  const [editPaid, setEditPaid] = useState(false);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [togglingPaymentId, setTogglingPaymentId] = useState<number | null>(null);

  // Delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Add entry state
  const [showAddForm, setShowAddForm] = useState(false);
  const [addName, setAddName] = useState('');
  const [addNumber, setAddNumber] = useState('');
  const [addSize, setAddSize] = useState<ShirtSize>('XL');
  const [addPaid, setAddPaid] = useState(false);
  const [adding, setAdding] = useState(false);

  const sizeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of SHIRT_SIZES) counts[s] = 0;
    for (const o of orders) {
      counts[o.size] = (counts[o.size] ?? 0) + 1;
    }
    return counts;
  }, [orders]);

  const paidCount = useMemo(() => orders.filter((o) => o.paid).length, [orders]);
  const unpaidCount = orders.length - paidCount;

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (paymentFilter === 'PAID' && !o.paid) return false;
      if (paymentFilter === 'UNPAID' && o.paid) return false;
      if (!q) return true;
      return (
        o.name.toLowerCase().includes(q) ||
        String(o.shirtNumber).includes(q) ||
        String(o.shirtNumber).padStart(2, '0').includes(q) ||
        o.size.toLowerCase().includes(q) ||
        (o.paid ? 'paid' : 'unpaid').includes(q)
      );
    });
  }, [orders, searchQuery, paymentFilter]);

  function clearSensitiveState() {
    setOrders([]);
    setEditingId(null);
    setEditName('');
    setEditNumber('');
    setEditSize('XL');
    setEditPaid(false);
    setConfirmDeleteId(null);
    setShowAddForm(false);
    setAddName('');
    setAddNumber('');
    setAddSize('XL');
    setAddPaid(false);
    setSearchQuery('');
    setPaymentFilter('ALL');
  }

  async function adminFetch<T extends Record<string, unknown>>(
    url: string,
    init: RequestInit = {}
  ): Promise<AdminFetchResult<T>> {
    const headers: Record<string, string> = {
      'X-Requested-With': 'XMLHttpRequest',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    };

    try {
      const res = await fetch(url, {
        ...init,
        cache: 'no-store',
        headers: {
          ...headers,
          ...(init.headers as Record<string, string> | undefined),
        },
      });

      if (res.status === 401) {
        clearSensitiveState();
        setStatusError('Your admin session has expired. Please sign in again.');
        router.refresh();
        return { ok: false, unauthorized: true };
      }

      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        return {
          ok: false,
          unauthorized: false,
          error: typeof data.error === 'string' ? data.error : '',
        };
      }

      return { ok: true, data: data as T };
    } catch {
      return {
        ok: false,
        unauthorized: false,
        error: 'Network error. Please try again.',
      };
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setStatusError(null);
    setLoggingOut(true);
    try {
      const res = await fetch('/api/admin/logout', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!res.ok && res.status !== 401) {
        setStatusError('Could not sign out cleanly. Please try again.');
        return;
      }
      clearSensitiveState();
      router.refresh();
    } catch {
      setStatusError('Network error while signing out. Please try again.');
    } finally {
      setLoggingOut(false);
    }
  }

  async function toggleSubmissionsLock() {
    if (togglingLock) return;
    setStatusError(null);
    setTogglingLock(true);
    try {
      const nextValue = !submissionsOpen;
      const result = await adminFetch<{ submissionsOpen: boolean }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ submissionsOpen: nextValue }),
      });
      if (!result.ok) {
        if (!result.unauthorized) {
          setStatusError(result.error || 'Could not update lock state.');
        }
        return;
      }
      setSubmissionsOpen(Boolean(result.data.submissionsOpen));
    } finally {
      setTogglingLock(false);
    }
  }

  function startEdit(order: AdminOrderRecord) {
    setStatusError(null);
    setConfirmDeleteId(null);
    setEditingId(order.id);
    setEditName(order.name);
    setEditNumber(String(order.shirtNumber));
    setEditSize((SHIRT_SIZES.includes(order.size as ShirtSize) ? order.size : 'XL') as ShirtSize);
    setEditPaid(Boolean(order.paid));
  }

  async function saveEdit(id: number) {
    const parsedNumber = parseStrictShirtNumber(editNumber);
    if (parsedNumber === null) {
      setStatusError(
        `Please enter a valid whole number between ${MIN_SHIRT_NUMBER} and ${MAX_SHIRT_NUMBER}.`
      );
      return;
    }

    setStatusError(null);
    setSavingId(id);
    try {
      const result = await adminFetch<{ order: AdminOrderRecord }>(`/api/admin/orders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          shirtNumber: parsedNumber,
          size: editSize,
          paid: editPaid,
        }),
      });
      if (!result.ok) {
        if (!result.unauthorized) {
          setStatusError(result.error || 'Could not update row.');
        }
        return;
      }
      const updated = result.data.order;
      setOrders((prev) =>
        prev
          .map((o) => (o.id === id ? updated : o))
          .sort((a, b) => a.shirtNumber - b.shirtNumber)
      );
      setEditingId(null);
    } finally {
      setSavingId(null);
    }
  }

  async function updatePaymentStatus(id: number, paid: boolean) {
    if (editingId === id) {
      setEditPaid(paid);
      return;
    }

    setStatusError(null);
    setTogglingPaymentId(id);

    // Optimistic update
    const previous = orders.find((o) => o.id === id)?.paid ?? false;
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, paid } : o)));

    try {
      const result = await adminFetch<{ order: AdminOrderRecord }>(`/api/admin/orders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ paid }),
      });
      if (!result.ok) {
        if (!result.unauthorized) {
          setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, paid: previous } : o)));
          setStatusError(result.error || 'Could not update payment status.');
        }
        return;
      }
      const updated = result.data.order;
      setOrders((prev) => prev.map((o) => (o.id === id ? updated : o)));
    } finally {
      setTogglingPaymentId(null);
    }
  }

  async function deleteRow(id: number) {
    setStatusError(null);
    setDeletingId(id);
    try {
      const result = await adminFetch<{ deletedId: number }>(`/api/admin/orders/${id}`, {
        method: 'DELETE',
      });
      if (!result.ok) {
        if (!result.unauthorized) {
          setStatusError(result.error || 'Could not delete row.');
        }
        return;
      }
      setOrders((prev) => prev.filter((o) => o.id !== id));
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  }

  async function handleAdminAdd(e: React.FormEvent) {
    e.preventDefault();
    const parsedNumber = parseStrictShirtNumber(addNumber);
    if (parsedNumber === null) {
      setStatusError(
        `Please enter a valid whole number between ${MIN_SHIRT_NUMBER} and ${MAX_SHIRT_NUMBER}.`
      );
      return;
    }

    setStatusError(null);
    setAdding(true);
    try {
      const result = await adminFetch<{ order: AdminOrderRecord }>('/api/admin/orders', {
        method: 'POST',
        body: JSON.stringify({
          name: addName,
          shirtNumber: parsedNumber,
          size: addSize,
          paid: addPaid,
        }),
      });
      if (!result.ok) {
        if (!result.unauthorized) {
          setStatusError(result.error || 'Could not add entry.');
        }
        return;
      }
      const created = result.data.order;
      setOrders((prev) => [...prev, created].sort((a, b) => a.shirtNumber - b.shirtNumber));
      setAddName('');
      setAddNumber('');
      setAddPaid(false);
      setShowAddForm(false);
    } finally {
      setAdding(false);
    }
  }

  function exportCsv() {
    const csv = buildOrdersCsv(filteredOrders);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shirt-roster-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      {/* MD3 Header */}
      <header className="no-print mb-6 flex flex-col gap-4 rounded-[28px] border border-[#222f4d] bg-[#0a0f1e]/95 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#7dd3fc]/30 bg-[#113457] text-[#7dd3fc]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-[#eef4ff] sm:text-2xl">
              Admin Roster Editor
            </h1>
            <p className="text-xs text-[#9ab0d6]">
              Only you can edit rows, track payment status, lock submissions, or export.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={togglingLock}
            onClick={toggleSubmissionsLock}
            className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition disabled:opacity-60 ${
              submissionsOpen
                ? 'border-amber-400/30 bg-amber-950/40 text-amber-200 hover:bg-amber-950/60'
                : 'border-[#7dd3fc]/35 bg-[#113457] text-[#cdeeff] hover:bg-[#1a4673]'
            }`}
          >
            {submissionsOpen ? (
              <>
                <Lock className="h-3.5 w-3.5" />
                Lock Public Form
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5" />
                Unlock Public Form
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#7dd3fc] px-4 py-2 text-xs font-semibold text-[#041c2e] transition hover:bg-[#bae6fd]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Entry
          </button>

          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#3c507a] bg-[#0f172a] px-4 py-2 text-xs font-medium text-[#eef4ff] hover:bg-[#15203b]"
          >
            <Download className="h-3.5 w-3.5 text-[#7dd3fc]" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#3c507a] bg-[#0f172a] px-4 py-2 text-xs font-medium text-[#eef4ff] hover:bg-[#15203b]"
          >
            <Printer className="h-3.5 w-3.5 text-[#7dd3fc]" />
            Print
          </button>

          <button
            type="button"
            disabled={loggingOut}
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-950/40 px-4 py-2 text-xs font-medium text-rose-200 hover:bg-rose-950/60 disabled:opacity-60"
          >
            <LogOut className="h-3.5 w-3.5" />
            {loggingOut ? 'Signing Out...' : 'Sign Out'}
          </button>
        </div>
      </header>

      {/* Size & Payment Tally Summary */}
      <div className="mb-6 grid grid-cols-3 gap-2.5 sm:grid-cols-9">
        <div className="rounded-2xl border border-[#7dd3fc]/35 bg-[#113457] p-3.5 text-center">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#cdeeff]">
            Total
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-[#eef4ff]">{orders.length}</div>
        </div>
        <div className="rounded-2xl border border-emerald-400/35 bg-emerald-950/40 p-3.5 text-center">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-200">
            Paid
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-100">{paidCount}</div>
        </div>
        {SHIRT_SIZES.map((s) => (
          <div key={s} className="rounded-2xl border border-[#222f4d] bg-[#0f172a] p-3.5 text-center">
            <div className="font-mono text-[11px] font-medium text-[#9ab0d6]">{s}</div>
            <div className="mt-1 font-mono text-xl font-bold text-[#eef4ff]">
              {sizeCounts[s] ?? 0}
            </div>
          </div>
        ))}
      </div>

      {statusError && (
        <div className="no-print mb-5 flex items-start gap-2.5 rounded-2xl border border-rose-400/35 bg-rose-950/45 p-4 text-sm text-rose-100">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{statusError}</span>
        </div>
      )}

      {/* Optional Add Entry Bar */}
      {showAddForm && (
        <form
          onSubmit={handleAdminAdd}
          className="no-print mb-6 grid gap-3 rounded-[24px] border border-[#7dd3fc]/35 bg-[#0f172a] p-5 sm:grid-cols-12 sm:items-end"
        >
          <div className="sm:col-span-4">
            <label className="mb-1.5 block text-xs font-medium text-[#9ab0d6]">Name on Shirt</label>
            <input
              type="text"
              required
              maxLength={40}
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="e.g. Rutaab Ali"
              className="w-full rounded-xl border border-[#2c3c61] bg-[#060913] px-3.5 py-2.5 text-sm text-[#eef4ff] outline-none focus:border-[#7dd3fc]"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-[#9ab0d6]">
              Number (0–99)
            </label>
            <input
              type="number"
              min={MIN_SHIRT_NUMBER}
              max={MAX_SHIRT_NUMBER}
              required
              value={addNumber}
              onChange={(e) => setAddNumber(e.target.value)}
              placeholder="15"
              className="w-full rounded-xl border border-[#2c3c61] bg-[#060913] px-3.5 py-2.5 font-mono text-sm text-[#eef4ff] outline-none focus:border-[#7dd3fc]"
            />
          </div>
          <div className="sm:col-span-1">
            <label className="mb-1.5 block text-xs font-medium text-[#9ab0d6]">Size</label>
            <select
              value={addSize}
              onChange={(e) => setAddSize(e.target.value as ShirtSize)}
              className="w-full rounded-xl border border-[#2c3c61] bg-[#060913] px-2.5 py-2.5 font-mono text-sm text-[#eef4ff] outline-none focus:border-[#7dd3fc]"
            >
              {SHIRT_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-xs font-medium text-[#9ab0d6]">Payment</span>
            <div className="flex items-center gap-3 rounded-xl border border-[#2c3c61] bg-[#060913] px-3 py-2.5 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-emerald-200">
                <input
                  type="radio"
                  name="add-paid"
                  checked={addPaid}
                  onChange={() => setAddPaid(true)}
                  className="accent-[#7dd3fc]"
                />
                Paid
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#9ab0d6]">
                <input
                  type="radio"
                  name="add-paid"
                  checked={!addPaid}
                  onChange={() => setAddPaid(false)}
                  className="accent-[#7dd3fc]"
                />
                Unpaid
              </label>
            </div>
          </div>
          <div className="flex gap-2 sm:col-span-3">
            <button
              type="submit"
              disabled={adding}
              className="flex-1 rounded-full bg-[#7dd3fc] px-4 py-2.5 text-xs font-semibold text-[#041c2e] hover:bg-[#bae6fd] disabled:opacity-60"
            >
              {adding ? 'Saving...' : 'Save Row'}
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-full border border-[#3c507a] px-4 py-2.5 text-xs text-[#cdeeff] hover:bg-[#15203b]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Editable Sheet */}
      <div className="overflow-hidden rounded-[28px] border border-[#222f4d] bg-[#0f172a]">
        <div className="no-print flex flex-col gap-3 border-b border-[#222f4d] bg-[#15203b] px-6 py-4 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c92bd]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by name, number, size..."
                className="w-full rounded-full border border-[#2c3c61] bg-[#0a0f1e] py-2 pl-10 pr-4 text-xs text-[#eef4ff] placeholder-[#5b719c] outline-none focus:border-[#7dd3fc]"
              />
            </div>

            {/* Admin-only Payment Filter Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPaymentFilter('ALL')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  paymentFilter === 'ALL'
                    ? 'bg-[#113457] text-[#cdeeff] ring-1 ring-[#7dd3fc]/50'
                    : 'bg-[#0a0f1e] text-[#9ab0d6] hover:bg-[#1c2b4f] hover:text-[#eef4ff]'
                }`}
              >
                All ({orders.length})
              </button>
              <button
                type="button"
                onClick={() => setPaymentFilter('PAID')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  paymentFilter === 'PAID'
                    ? 'bg-emerald-950/80 text-emerald-200 ring-1 ring-emerald-400/50'
                    : 'bg-[#0a0f1e] text-[#9ab0d6] hover:bg-[#1c2b4f] hover:text-[#eef4ff]'
                }`}
              >
                Paid Only ({paidCount})
              </button>
              <button
                type="button"
                onClick={() => setPaymentFilter('UNPAID')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                  paymentFilter === 'UNPAID'
                    ? 'bg-amber-950/70 text-amber-200 ring-1 ring-amber-400/50'
                    : 'bg-[#0a0f1e] text-[#9ab0d6] hover:bg-[#1c2b4f] hover:text-[#eef4ff]'
                }`}
              >
                Unpaid ({unpaidCount})
              </button>
            </div>
          </div>

          <Link href="/" className="text-xs font-medium text-[#7dd3fc] hover:text-[#bae6fd]">
            View Public Page →
          </Link>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#222f4d] bg-[#0a0f1e] text-[11px] font-semibold uppercase tracking-wider text-[#9ab0d6]">
                <th className="w-14 border-r border-[#1b2640] px-4 py-3.5 text-center font-mono">
                  Row
                </th>
                <th className="border-r border-[#1b2640] px-4 py-3.5">Name on Shirt</th>
                <th className="w-28 border-r border-[#1b2640] px-4 py-3.5">Number</th>
                <th className="w-24 border-r border-[#1b2640] px-4 py-3.5">Size</th>
                <th className="w-48 border-r border-[#1b2640] px-4 py-3.5">
                  Payment (Admin Only)
                </th>
                <th className="no-print w-44 px-4 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2640]">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-sm text-[#7c92bd]">
                    No entries match the current filter.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((order, index) => {
                  const isEditing = editingId === order.id;
                  const isConfirmingDelete = confirmDeleteId === order.id;
                  const currentPaid = isEditing ? editPaid : order.paid;

                  return (
                    <tr
                      key={order.id}
                      className="odd:bg-[#0f172a] even:bg-[#0b1120] hover:bg-[#16223e]"
                    >
                      <td className="border-r border-[#1b2640] px-4 py-3 text-center font-mono text-xs text-[#6982b0]">
                        {index + 1}
                      </td>

                      <td className="border-r border-[#1b2640] px-4 py-2.5">
                        {isEditing ? (
                          <input
                            type="text"
                            required
                            maxLength={40}
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full rounded-xl border border-[#7dd3fc]/70 bg-[#060913] px-3 py-1.5 text-sm text-[#eef4ff] outline-none"
                          />
                        ) : (
                          <span className="font-medium text-[#eef4ff]">{order.name}</span>
                        )}
                      </td>

                      <td className="border-r border-[#1b2640] px-4 py-2.5 font-mono">
                        {isEditing ? (
                          <input
                            type="number"
                            inputMode="numeric"
                            required
                            min={MIN_SHIRT_NUMBER}
                            max={MAX_SHIRT_NUMBER}
                            value={editNumber}
                            onChange={(e) => setEditNumber(e.target.value)}
                            className="w-20 rounded-xl border border-[#7dd3fc]/70 bg-[#060913] px-3 py-1.5 text-sm text-[#eef4ff] outline-none"
                          />
                        ) : (
                          <span className="inline-flex min-w-[3rem] items-center justify-center rounded-full border border-[#7dd3fc]/35 bg-[#113457] px-2.5 py-0.5 text-xs font-bold text-[#bae6fd]">
                            #{String(order.shirtNumber).padStart(2, '0')}
                          </span>
                        )}
                      </td>

                      <td className="border-r border-[#1b2640] px-4 py-2.5 font-mono">
                        {isEditing ? (
                          <select
                            value={editSize}
                            onChange={(e) => setEditSize(e.target.value as ShirtSize)}
                            className="rounded-xl border border-[#7dd3fc]/70 bg-[#060913] px-2.5 py-1.5 text-xs text-[#eef4ff] outline-none"
                          >
                            {SHIRT_SIZES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="inline-flex min-w-[2.5rem] items-center justify-center rounded-lg border border-[#2c3c61] bg-[#15203b] px-2.5 py-0.5 text-xs font-semibold text-[#eef4ff]">
                            {order.size}
                          </span>
                        )}
                      </td>

                      {/* Admin-Only Payment Radio Field */}
                      <td className="border-r border-[#1b2640] px-4 py-2.5">
                        <fieldset
                          disabled={togglingPaymentId === order.id}
                          aria-label={`Payment status for ${order.name}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#222f4d] bg-[#060913] p-1"
                        >
                          <label
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                              currentPaid
                                ? 'bg-emerald-950/90 text-emerald-200 ring-1 ring-emerald-400/50'
                                : 'text-[#7c92bd] hover:text-[#eef4ff]'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`payment-${order.id}`}
                              value="paid"
                              checked={currentPaid}
                              onChange={() => updatePaymentStatus(order.id, true)}
                              className="h-3.5 w-3.5 accent-[#7dd3fc]"
                            />
                            Paid
                          </label>
                          <label
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                              !currentPaid
                                ? 'bg-[#15203b] text-[#cdeeff] ring-1 ring-[#3c507a]'
                                : 'text-[#7c92bd] hover:text-[#eef4ff]'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`payment-${order.id}`}
                              value="unpaid"
                              checked={!currentPaid}
                              onChange={() => updatePaymentStatus(order.id, false)}
                              className="h-3.5 w-3.5 accent-[#7dd3fc]"
                            />
                            Unpaid
                          </label>
                        </fieldset>
                      </td>

                      <td className="no-print px-4 py-2.5 text-right">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingId === order.id}
                              onClick={() => saveEdit(order.id)}
                              className="inline-flex items-center gap-1 rounded-full bg-[#7dd3fc] px-3 py-1 text-xs font-semibold text-[#041c2e] hover:bg-[#bae6fd] disabled:opacity-60"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="inline-flex items-center gap-1 rounded-full border border-[#3c507a] px-2.5 py-1 text-xs text-[#cdeeff] hover:bg-[#15203b]"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : isConfirmingDelete ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingId === order.id}
                              onClick={() => deleteRow(order.id)}
                              className="rounded-full bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-60"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === order.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-full border border-[#3c507a] px-2.5 py-1 text-xs text-[#cdeeff] disabled:opacity-60"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => startEdit(order)}
                              className="inline-flex items-center gap-1 rounded-full border border-[#3c507a] bg-[#15203b] px-3 py-1 text-xs font-medium text-[#cdeeff] hover:border-[#7dd3fc]/60 hover:bg-[#1c2b4f]"
                            >
                              <Edit3 className="h-3.5 w-3.5 text-[#7dd3fc]" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null);
                                setConfirmDeleteId(order.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-rose-400/30 bg-rose-950/40 px-3 py-1 text-xs font-medium text-rose-200 hover:bg-rose-950/60"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
