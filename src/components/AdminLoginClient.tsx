'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ShieldCheck } from 'lucide-react';

interface AdminLoginClientProps {
  slug: string;
}

/**
 * Unauthenticated admin login form. Kept separate from AdminRosterClient so the
 * admin editor bundle is not shipped prior to authentication.
 */
export function AdminLoginClient({ slug }: AdminLoginClientProps) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [isPending, startTransition] = useTransition();

  const busy = loggingIn || isPending;

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        cache: 'no-store',
        body: JSON.stringify({ slug, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data.error || 'Invalid credentials.');
        return;
      }

      setPassword('');
      startTransition(() => {
        router.refresh();
      });
    } catch {
      setLoginError('Network error. Please try again.');
    } finally {
      setLoggingIn(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-md rounded-[28px] border border-[#222f4d] bg-[#0f172a] p-8">
        <div className="mb-6 flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#7dd3fc]/30 bg-[#113457] text-[#7dd3fc]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[#eef4ff]">Admin Control Panel</h1>
            <p className="text-xs text-[#9ab0d6]">Restricted editor access for Shirt Roster</p>
          </div>
        </div>

        {loginError && (
          <div className="mb-5 flex items-start gap-2.5 rounded-2xl border border-rose-400/35 bg-rose-950/45 p-3.5 text-xs text-rose-100">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>{loginError}</span>
          </div>
        )}

        <form onSubmit={handleLogin} className="space-y-5">
          <div>
            <label
              htmlFor="admin-pw"
              className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[#9ab0d6]"
            >
              Admin Password
            </label>
            <input
              id="admin-pw"
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              disabled={busy}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              className="w-full rounded-2xl border border-[#2c3c61] bg-[#060913] px-4 py-3 text-sm text-[#eef4ff] placeholder-[#52658d] outline-none focus:border-[#7dd3fc] focus:ring-2 focus:ring-[#7dd3fc]/20 disabled:opacity-60"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-full bg-[#7dd3fc] px-5 py-3 text-sm font-semibold text-[#041c2e] transition hover:bg-[#bae6fd] disabled:opacity-60"
          >
            {busy ? 'Verifying...' : 'Unlock Admin Sheet'}
          </button>
        </form>

        <div className="mt-6 border-t border-[#222f4d] pt-4 text-center">
          <Link href="/" className="text-xs text-[#9ab0d6] hover:text-[#7dd3fc]">
            ← Back to Public Shirt Form
          </Link>
        </div>
      </div>
    </div>
  );
}
