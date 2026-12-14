import { NextResponse } from 'next/server';

const MAX_RATE_LIMIT_KEYS = 5000;
const rateLimitStore = new Map<string, number[]>();

export const NO_STORE_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-store, max-age=0',
};

export function withNoStoreHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers);
  merged.set('Cache-Control', 'private, no-store, max-age=0');
  return merged;
}

export function jsonNoStore(body: unknown, init?: ResponseInit): NextResponse {
  return NextResponse.json(body, {
    ...init,
    headers: withNoStoreHeaders(init?.headers),
  });
}

export function getClientIp(request: Request): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercelIp) return vercelIp;

  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwardedFor) return forwardedFor;

  return 'unknown';
}

function safeParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function verifySameOrigin(request: Request): NextResponse | null {
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return jsonNoStore({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
  }

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  const hostHeader = request.headers.get('host')?.split(',')[0]?.trim().toLowerCase();
  const requestUrl = safeParseUrl(request.url);
  const expectedHost = forwardedHost || hostHeader || requestUrl?.host.toLowerCase() || '';

  const originHeader = request.headers.get('origin')?.trim();
  if (originHeader !== undefined) {
    const originUrl = safeParseUrl(originHeader);
    if (!originUrl || !expectedHost || originUrl.host.toLowerCase() !== expectedHost) {
      return jsonNoStore({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
    }
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
      return jsonNoStore({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
    }
    const forwardedProto = request.headers
      .get('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto && originUrl.protocol !== `${forwardedProto}:`) {
      return jsonNoStore({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
    }
    return null;
  }

  if (secFetchSite === 'same-site') {
    return jsonNoStore({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
  }

  const refererHeader = request.headers.get('referer')?.trim();
  if (refererHeader) {
    const refererUrl = safeParseUrl(refererHeader);
    if (!refererUrl || !expectedHost || refererUrl.host.toLowerCase() !== expectedHost) {
      return jsonNoStore({ error: 'Cross-origin requests are not allowed.' }, { status: 403 });
    }
  }

  return null;
}

export type BoundedJsonResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse };

export async function readBoundedJsonBody(
  request: Request,
  maxBytes = 8192
): Promise<BoundedJsonResult> {
  const contentType = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') {
    return {
      ok: false,
      response: jsonNoStore(
        { error: 'Content-Type must be application/json.' },
        { status: 415 }
      ),
    };
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        response: jsonNoStore(
          { error: 'Request payload is too large.' },
          { status: 413 }
        ),
      };
    }
  }

  let rawText: string;
  if (!request.body) {
    rawText = await request.text();
    if (Buffer.byteLength(rawText, 'utf8') > maxBytes) {
      return {
        ok: false,
        response: jsonNoStore(
          { error: 'Request payload is too large.' },
          { status: 413 }
        ),
      };
    }
  } else {
    const reader = request.body.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return {
              ok: false,
              response: jsonNoStore(
                { error: 'Request payload is too large.' },
                { status: 413 }
              ),
            };
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      }
    } finally {
      reader.releaseLock();
    }

    rawText = Buffer.concat(chunks).toString('utf8');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: jsonNoStore({ error: 'Invalid JSON request body.' }, { status: 400 }),
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      response: jsonNoStore(
        { error: 'Request body must be a JSON object.' },
        { status: 400 }
      ),
    };
  }

  return { ok: true, data: parsed as Record<string, unknown> };
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const cutoff = now - windowMs;

  const existing = rateLimitStore.get(key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length === 0) {
    rateLimitStore.delete(key);
  }

  if (active.length >= limit) {
    // Refresh insertion order for LRU eviction.
    rateLimitStore.delete(key);
    rateLimitStore.set(key, active);
    const retryAfterSeconds = Math.max(1, Math.ceil((active[0] + windowMs - now) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  if (!rateLimitStore.has(key) && rateLimitStore.size >= MAX_RATE_LIMIT_KEYS) {
    // First sweep stale entries before evicting the oldest active entry.
    for (const [k, timestamps] of rateLimitStore.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        rateLimitStore.delete(k);
      } else {
        rateLimitStore.set(k, fresh);
      }
    }
    while (rateLimitStore.size >= MAX_RATE_LIMIT_KEYS) {
      const oldestKey = rateLimitStore.keys().next().value;
      if (oldestKey === undefined) break;
      rateLimitStore.delete(oldestKey);
    }
  }

  active.push(now);
  rateLimitStore.delete(key);
  rateLimitStore.set(key, active);

  return {
    allowed: true,
    remaining: Math.max(0, limit - active.length),
    retryAfterSeconds: 0,
  };
}

export function rateLimitResponse(
  retryAfterSeconds: number,
  message = 'Too many requests. Please try again later.'
): NextResponse {
  return jsonNoStore(
    { error: message },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSeconds),
      },
    }
  );
}

export function _resetRateLimitStore(): void {
  rateLimitStore.clear();
}
