'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Grid3X3,
  Hash,
  Lock,
  RefreshCw,
  Search,
  Table2,
  User,
} from 'lucide-react';
import { MAX_SHIRT_NUMBER, MIN_SHIRT_NUMBER, SHIRT_SIZES, type ShirtSize } from '@/lib/validation';

export interface OrderRecord {
  name: string;
  shirtNumber: number;
  size: string;
  createdAt: string;
}

/**
 * Parses a strict non-negative integer shirt number within [MIN_SHIRT_NUMBER, MAX_SHIRT_NUMBER].
 * Returns null for empty, whitespace, decimal, or out-of-range strings so "" never coerces to 0.
 */
export function parseStrictShirtNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '' || !/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < MIN_SHIRT_NUMBER || num > MAX_SHIRT_NUMBER) {
    return null;
  }
  return num;
}

interface PublicRosterClientProps {
  initialOrders: OrderRecord[];
  initialSubmissionsOpen: boolean;
}

type SortKey = 'shirtNumber' | 'name' | 'size' | 'createdAt';
type SortDir = 'asc' | 'desc';

export function PublicRosterClient({
  initialOrders,
  initialSubmissionsOpen,
}: PublicRosterClientProps) {
  const [orders, setOrders] = useState<OrderRecord[]>(initialOrders);
  const [submissionsOpen, setSubmissionsOpen] = useState(initialSubmissionsOpen);

  // Form state
  const [name, setName] = useState('');
  const [shirtNumber, setShirtNumber] = useState('');
  const [size, setSize] = useState<ShirtSize>('XL');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showBoard, setShowBoard] = useState(false);

  // Sheet filter/sort state
  const [searchQuery, setSearchQuery] = useState('');
  const [sizeFilter, setSizeFilter] = useState<'ALL' | ShirtSize>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('shirtNumber');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [refreshing, setRefreshing] = useState(false);

  const takenByNumber = useMemo(() => {
    const map = new Map<number, OrderRecord>();
    for (const order of orders) {
      map.set(order.shirtNumber, order);
    }
    return map;
  }, [orders]);

  const parsedInputNumber = useMemo(() => parseStrictShirtNumber(shirtNumber), [shirtNumber]);

  const conflictOrder =
    parsedInputNumber !== null ? takenByNumber.get(parsedInputNumber) ?? null : null;

  const sizeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of SHIRT_SIZES) counts[s] = 0;
    for (const o of orders) {
      counts[o.size] = (counts[o.size] ?? 0) + 1;
    }
    return counts;
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sizeOrder = new Map<string, number>(SHIRT_SIZES.map((s, idx) => [s, idx]));

    return orders
      .filter((o) => {
        if (sizeFilter !== 'ALL' && o.size !== sizeFilter) return false;
        if (!q) return true;
        return (
          o.name.toLowerCase().includes(q) ||
          String(o.shirtNumber).includes(q) ||
          String(o.shirtNumber).padStart(2, '0').includes(q) ||
          o.size.toLowerCase().includes(q)
        );
      })
      .slice()
      .sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'shirtNumber') {
          cmp = a.shirtNumber - b.shirtNumber;
        } else if (sortKey === 'name') {
          cmp = a.name.localeCompare(b.name);
        } else if (sortKey === 'size') {
          cmp = (sizeOrder.get(a.size) ?? 99) - (sizeOrder.get(b.size) ?? 99);
        } else {
          cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
  }, [orders, searchQuery, sizeFilter, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  async function refreshOrders() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/orders', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setOrders(data.orders ?? []);
        setSubmissionsOpen(Boolean(data.submissionsOpen));
      }
    } catch {
      // Ignore background refresh failures; callers display primary action errors.
    } finally {
      setRefreshing(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!submissionsOpen) {
      setErrorMsg('Submissions are currently locked by the organizer.');
      return;
    }

    if (parsedInputNumber === null) {
      setErrorMsg(
        `Please enter a valid whole number between ${MIN_SHIRT_NUMBER} and ${MAX_SHIRT_NUMBER}.`
      );
      return;
    }

    if (conflictOrder) {
      setErrorMsg(
        `Shirt number #${parsedInputNumber} is already claimed by ${conflictOrder.name}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          name,
          shirtNumber: parsedInputNumber,
          size,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not save your order.');
        await refreshOrders();
        return;
      }

      const created: OrderRecord = data.order;
      setOrders((prev) => [...prev, created].sort((a, b) => a.shirtNumber - b.shirtNumber));
      setSuccessMsg(
        `Saved! ${created.name} — #${String(created.shirtNumber).padStart(2, '0')} (${created.size}) is locked in.`
      );
      setName('');
      setShirtNumber('');
    } catch {
      setErrorMsg('Network error while submitting. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      {/* MD3 Elevated Form Card */}
      <section className="mb-8 rounded-[28px] border border-[#222f4d] bg-[#0f172a] p-6 sm:p-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold text-[#eef4ff]">Claim Your Entry</h1>
            <p className="text-xs text-[#9ab0d6]">
              Each jersey number can only be claimed once.
            </p>
          </div>
          <span className="rounded-full border border-[#222f4d] bg-[#15203b] px-3 py-1 text-[11px] font-medium text-[#9ab0d6]">
            Unique # Rule Active
          </span>
        </div>

        {!submissionsOpen && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-950/40 p-4 text-sm text-amber-100">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              The organizer has locked new submissions. You can still browse the read-only order sheet below.
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-rose-400/35 bg-rose-950/45 p-4 text-sm text-rose-100">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-[#38bdf8]/40 bg-[#113457] p-4 text-sm text-[#cdeeff]">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#7dd3fc]" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid gap-5 md:grid-cols-2">
            {/* MD3 Outlined Text Field: Name */}
            <div>
              <label
                htmlFor="shirt-name"
                className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[#9ab0d6]"
              >
                Name on Shirt
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6982b0]" />
                <input
                  id="shirt-name"
                  type="text"
                  required
                  maxLength={40}
                  disabled={!submissionsOpen || submitting}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rutaab Ali"
                  className="w-full rounded-2xl border border-[#2c3c61] bg-[#060913] py-3.5 pl-11 pr-4 text-sm text-[#eef4ff] placeholder-[#52658d] outline-none transition focus:border-[#7dd3fc] focus:ring-2 focus:ring-[#7dd3fc]/20 disabled:cursor-not-allowed disabled:opacity-60"
                />
              </div>
              <p className="mt-1.5 text-xs text-[#7c92bd]">2–40 characters printed on the shirt.</p>
            </div>

            {/* MD3 Outlined Text Field: Number */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="shirt-number"
                  className="text-xs font-semibold uppercase tracking-wider text-[#9ab0d6]"
                >
                  Shirt Number (0–99)
                </label>
                <button
                  type="button"
                  onClick={() => setShowBoard((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-[#7dd3fc] transition hover:bg-[#15203b]"
                >
                  <Grid3X3 className="h-3.5 w-3.5" />
                  {showBoard ? 'Hide Board' : 'Number Board'}
                </button>
              </div>

              <div className="relative">
                <Hash className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6982b0]" />
                <input
                  id="shirt-number"
                  type="number"
                  inputMode="numeric"
                  min={MIN_SHIRT_NUMBER}
                  max={MAX_SHIRT_NUMBER}
                  required
                  disabled={!submissionsOpen || submitting}
                  value={shirtNumber}
                  onChange={(e) => setShirtNumber(e.target.value)}
                  placeholder="e.g. 15"
                  className={`w-full rounded-2xl border bg-[#060913] py-3.5 pl-11 pr-32 font-mono text-sm text-[#eef4ff] placeholder-[#52658d] outline-none transition focus:ring-2 disabled:cursor-not-allowed disabled:opacity-60 ${
                    conflictOrder
                      ? 'border-rose-400/70 focus:border-rose-400 focus:ring-rose-400/20'
                      : parsedInputNumber !== null
                        ? 'border-[#7dd3fc]/70 focus:border-[#7dd3fc] focus:ring-[#7dd3fc]/20'
                        : 'border-[#2c3c61] focus:border-[#7dd3fc] focus:ring-[#7dd3fc]/20'
                  }`}
                />
                {parsedInputNumber !== null && (
                  <span
                    className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-full px-3 py-1 text-[11px] font-semibold ${
                      conflictOrder
                        ? 'bg-rose-950/80 text-rose-200 ring-1 ring-rose-400/40'
                        : 'bg-[#113457] text-[#cdeeff] ring-1 ring-[#7dd3fc]/40'
                    }`}
                  >
                    {conflictOrder ? 'Taken' : 'Available'}
                  </span>
                )}
              </div>

              {conflictOrder ? (
                <p className="mt-1.5 text-xs text-rose-300">
                  Number #{parsedInputNumber} is already claimed by{' '}
                  <span className="font-semibold text-rose-200">{conflictOrder.name}</span>.
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-[#7c92bd]">Whole number from 0 to 99.</p>
              )}
            </div>
          </div>

          {showBoard && (
            <div className="rounded-2xl border border-[#222f4d] bg-[#0a0f1e] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#9ab0d6]">
                <span>Tap any open number to fill it in</span>
                <span>Light Blue = Open · Crossed = Taken</span>
              </div>
              <div className="grid grid-cols-10 gap-1.5">
                {Array.from({ length: 100 }, (_, n) => {
                  const owner = takenByNumber.get(n);
                  const isSelected = parsedInputNumber === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      disabled={Boolean(owner) || !submissionsOpen}
                      title={owner ? `#${n} taken by ${owner.name}` : `Select #${n}`}
                      onClick={() => {
                        setShirtNumber(String(n));
                        setErrorMsg(null);
                      }}
                      className={`h-8 rounded-lg font-mono text-xs font-medium transition ${
                        owner
                          ? 'cursor-not-allowed border border-[#172038] bg-[#070b15] text-[#45567a] line-through'
                          : isSelected
                            ? 'border border-[#7dd3fc] bg-[#7dd3fc] font-bold text-[#041c2e]'
                            : 'border border-[#222f4d] bg-[#15203b] text-[#bae6fd] hover:border-[#7dd3fc]/60 hover:bg-[#1c2b4f]'
                      }`}
                    >
                      {String(n).padStart(2, '0')}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* MD3 Segmented Size Chips */}
          <div>
            <span className="mb-2.5 block text-xs font-semibold uppercase tracking-wider text-[#9ab0d6]">
              Shirt Size
            </span>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
              {SHIRT_SIZES.map((s) => {
                const active = size === s;
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={!submissionsOpen || submitting}
                    onClick={() => setSize(s)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-full border py-2.5 font-mono text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                      active
                        ? 'border-[#7dd3fc] bg-[#113457] text-[#cdeeff] shadow-[inset_0_0_0_1px_rgba(125,211,252,0.4)]'
                        : 'border-[#273659] bg-[#0a0f1e] text-[#9ab0d6] hover:border-[#3c507a] hover:bg-[#15203b] hover:text-[#eef4ff]'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5 text-[#7dd3fc]" />}
                    {s}
                  </button>
                );
              })}
            </div>
          </div>

          {/* MD3 Filled Pill CTA */}
          <div className="pt-1">
            <button
              type="submit"
              disabled={!submissionsOpen || submitting || Boolean(conflictOrder)}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#7dd3fc] px-6 py-3.5 text-sm font-semibold text-[#041c2e] transition hover:bg-[#bae6fd] focus:outline-none focus:ring-2 focus:ring-[#7dd3fc]/50 disabled:cursor-not-allowed disabled:bg-[#162442] disabled:text-[#6982b0]"
            >
              {submitting ? 'Saving to Roster...' : 'Submit Shirt Order'}
            </button>
          </div>
        </form>
      </section>

      {/* MD3 Tonal Sheet Card (Read-Only) */}
      <section className="overflow-hidden rounded-[28px] border border-[#222f4d] bg-[#0f172a]">
        {/* Sheet Toolbar */}
        <div className="flex flex-col gap-4 border-b border-[#222f4d] bg-[#15203b] px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#113457] text-[#7dd3fc]">
                <Table2 className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#eef4ff]">Shirt Order Sheet</h2>
                <p className="text-[11px] text-[#9ab0d6]">
                  Live read-only roster · Only admin can edit
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={refreshOrders}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#3c507a] bg-[#0f172a] px-4 py-2 text-xs font-medium text-[#cdeeff] transition hover:bg-[#1c2b4f] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#7dd3fc] ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            {/* MD3 Search Bar */}
            <div className="relative flex-1 md:max-w-xs">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7c92bd]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or number..."
                className="w-full rounded-full border border-[#2c3c61] bg-[#0a0f1e] py-2 pl-10 pr-4 text-xs text-[#eef4ff] placeholder-[#5b719c] outline-none transition focus:border-[#7dd3fc]"
              />
            </div>

            {/* MD3 Filter Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSizeFilter('ALL')}
                className={`rounded-lg px-3 py-1.5 font-mono text-[11px] font-semibold transition ${
                  sizeFilter === 'ALL'
                    ? 'bg-[#113457] text-[#cdeeff] ring-1 ring-[#7dd3fc]/50'
                    : 'bg-[#0a0f1e] text-[#9ab0d6] hover:bg-[#1c2b4f] hover:text-[#eef4ff]'
                }`}
              >
                All ({orders.length})
              </button>
              {SHIRT_SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSizeFilter(s)}
                  className={`rounded-lg px-2.5 py-1.5 font-mono text-[11px] font-semibold transition ${
                    sizeFilter === s
                      ? 'bg-[#113457] text-[#cdeeff] ring-1 ring-[#7dd3fc]/50'
                      : 'bg-[#0a0f1e] text-[#9ab0d6] hover:bg-[#1c2b4f] hover:text-[#eef4ff]'
                  }`}
                >
                  {s}: {sizeCounts[s] ?? 0}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Spreadsheet Grid */}
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#222f4d] bg-[#0a0f1e] text-[11px] font-semibold uppercase tracking-wider text-[#9ab0d6]">
                <th className="w-16 border-r border-[#1b2640] px-4 py-3.5 text-center font-mono">
                  Row
                </th>
                <th className="border-r border-[#1b2640] px-4 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1.5 hover:text-[#7dd3fc]"
                  >
                    Name on Shirt
                    <ArrowUpDown className="h-3 w-3 opacity-70" />
                  </button>
                </th>
                <th className="w-32 border-r border-[#1b2640] px-4 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('shirtNumber')}
                    className="inline-flex items-center gap-1.5 hover:text-[#7dd3fc]"
                  >
                    Number
                    <ArrowUpDown className="h-3 w-3 opacity-70" />
                  </button>
                </th>
                <th className="w-28 border-r border-[#1b2640] px-4 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('size')}
                    className="inline-flex items-center gap-1.5 hover:text-[#7dd3fc]"
                  >
                    Size
                    <ArrowUpDown className="h-3 w-3 opacity-70" />
                  </button>
                </th>
                <th className="w-40 px-4 py-3.5">
                  <button
                    type="button"
                    onClick={() => toggleSort('createdAt')}
                    className="inline-flex items-center gap-1.5 hover:text-[#7dd3fc]"
                  >
                    Submitted
                    <ArrowUpDown className="h-3 w-3 opacity-70" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1b2640]">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-14 text-center text-sm text-[#7c92bd]">
                    {orders.length === 0
                      ? 'No orders yet. Submit the first name, number, and size above.'
                      : 'No rows match your current search or size filter.'}
                  </td>
                </tr>
              ) : (
                filteredOrders.map((order, index) => (
                  <tr
                    key={order.shirtNumber}
                    className="transition odd:bg-[#0f172a] even:bg-[#0b1120] hover:bg-[#16223e]"
                  >
                    <td className="border-r border-[#1b2640] px-4 py-3 text-center font-mono text-xs text-[#6982b0]">
                      {index + 1}
                    </td>
                    <td className="border-r border-[#1b2640] px-4 py-3 font-medium text-[#eef4ff]">
                      {order.name}
                    </td>
                    <td className="border-r border-[#1b2640] px-4 py-3 font-mono">
                      <span className="inline-flex min-w-[3rem] items-center justify-center rounded-full border border-[#7dd3fc]/35 bg-[#113457] px-2.5 py-0.5 text-xs font-bold text-[#bae6fd]">
                        #{String(order.shirtNumber).padStart(2, '0')}
                      </span>
                    </td>
                    <td className="border-r border-[#1b2640] px-4 py-3 font-mono">
                      <span className="inline-flex min-w-[2.5rem] items-center justify-center rounded-lg border border-[#2c3c61] bg-[#15203b] px-2.5 py-0.5 text-xs font-semibold text-[#eef4ff]">
                        {order.size}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[#9ab0d6]">
                      {new Date(order.createdAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
