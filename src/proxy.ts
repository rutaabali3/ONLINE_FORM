import { NextRequest, NextResponse } from 'next/server';

function buildPageCsp(nonce: string, isHttps: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isHttps ? ['upgrade-insecure-requests'] : []),
  ];
  return directives.join('; ');
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const isAdminApi = pathname === '/api/admin' || pathname.startsWith('/api/admin/');
  const isNonRootSlug = pathname !== '/' && !isApi;
  const isAdminPath = isAdminApi || isNonRootSlug;

  const isHttps =
    request.nextUrl.protocol === 'https:' ||
    request.headers.get('x-forwarded-proto') === 'https';

  const nonce = btoa(crypto.randomUUID());
  const csp = isApi
    ? "default-src 'none'; frame-ancestors 'none'"
    : buildPageCsp(nonce, isHttps);

  const requestHeaders = new Headers(request.headers);
  if (!isApi) {
    requestHeaders.set('x-nonce', nonce);
    requestHeaders.set('Content-Security-Policy', csp);
  }

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set('Content-Security-Policy', csp);
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set(
    'Strict-Transport-Security',
    'max-age=63072000; includeSubDomains; preload'
  );
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), interest-cohort=()'
  );

  if (isAdminPath) {
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  } else {
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (isApi) {
      response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    }
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|favicon\\.png|favicon\\.jpg|apple-touch-icon\\.png).*)',
  ],
};
