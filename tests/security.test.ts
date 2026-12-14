import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';

import { createMockDb } from './mock-db.mjs';
import {
  applyTestEnv,
  makeJsonRequest,
  parseSetCookieValue,
  resetTestGlobals,
} from './test-helpers.mjs';

import * as validation from '@/lib/validation';
import * as adminAuth from '@/lib/admin-auth';
import * as security from '@/lib/security';
import * as publicOrdersRoute from '@/app/api/orders/route';
import * as adminLoginRoute from '@/app/api/admin/login/route';
import * as adminLogoutRoute from '@/app/api/admin/logout/route';
import * as adminOrdersRoute from '@/app/api/admin/orders/route';
import * as adminOrderIdRoute from '@/app/api/admin/orders/[id]/route';
import * as adminSettingsRoute from '@/app/api/admin/settings/route';
import { buildOrdersCsv, sanitizeCsvCell } from '@/components/AdminRosterClient';
import { parseStrictShirtNumber } from '@/components/PublicRosterClient';
import { proxy } from '@/proxy';

declare global {
  var __TEST_COOKIES__: Map<string, string> | undefined;
}

function setAdminSessionCookie(): string {
  const token = adminAuth.createAdminSessionToken();
  globalThis.__TEST_COOKIES__?.set(adminAuth.ADMIN_COOKIE_NAME, token);
  return token;
}

describe('1. Input Validation & Mass Assignment (src/lib/validation.ts)', () => {
  it('normalizes valid names and rejects control, null, zero-width, and bidi chars', () => {
    assert.equal(validation.normalizeName('  Alex   Chen  '), 'Alex Chen');

    const badNames = [
      'A',
      '   ',
      ' A ',
      'X'.repeat(41),
      'X'.repeat(121),
      'Alex\u0000Chen',
      'Alex\u0007Chen',
      'Alex\u001BChen',
      'Alex\u007FChen',
      'Alex\u0085Chen',
      'Alex\u200BChen',
      'Alex\u202EChen',
      'Alex\uFEFFChen',
    ];
    for (const name of badNames) {
      const res = validation.shirtOrderInputSchema.safeParse({
        name,
        shirtNumber: 10,
        size: 'M',
      });
      assert.equal(res.success, false, `Expected name ${JSON.stringify(name)} to fail`);
    }

    const ok = validation.shirtOrderInputSchema.safeParse({
      name: '  Al  ',
      shirtNumber: 0,
      size: 'XS',
    });
    assert.equal(ok.success, true);
    if (ok.success) {
      assert.equal(ok.data.name, 'Al');
    }
  });

  it('strictly validates shirtNumber 0..99 and rejects coercion traps', () => {
    const validNumbers: unknown[] = [0, 99, '0', '07', '99', ' 15 '];
    for (const shirtNumber of validNumbers) {
      const res = validation.shirtOrderInputSchema.safeParse({
        name: 'Valid Name',
        shirtNumber,
        size: 'L',
      });
      assert.equal(res.success, true, `Expected shirtNumber ${String(shirtNumber)} to pass`);
    }

    const invalidNumbers: unknown[] = [
      null,
      undefined,
      '',
      '   ',
      false,
      true,
      [],
      {},
      -1,
      100,
      12.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1e2',
      '-0',
      '12.0',
      'abc',
    ];
    for (const shirtNumber of invalidNumbers) {
      const res = validation.shirtOrderInputSchema.safeParse({
        name: 'Valid Name',
        shirtNumber,
        size: 'L',
      });
      assert.equal(
        res.success,
        false,
        `Expected shirtNumber ${JSON.stringify(shirtNumber)} to fail`
      );
    }
  });

  it('rejects invalid sizes and extra mass-assignment keys via .strict()', () => {
    assert.equal(
      validation.shirtOrderInputSchema.safeParse({
        name: 'Valid Name',
        shirtNumber: 12,
        size: '4XL',
      }).success,
      false
    );

    assert.equal(
      validation.shirtOrderInputSchema.safeParse({
        name: 'Valid Name',
        shirtNumber: 12,
        size: 'XL',
        paid: true,
      }).success,
      false
    );

    assert.equal(
      validation.adminOrderInputSchema.safeParse({
        name: 'Valid Name',
        shirtNumber: 12,
        size: 'XL',
        id: 999,
      }).success,
      false
    );

    assert.equal(
      validation.adminPaymentPatchSchema.safeParse({
        paid: true,
        name: 'Tamper',
      }).success,
      false
    );

    assert.equal(
      validation.adminSettingsSchema.safeParse({
        submissionsOpen: false,
        extra: 1,
      }).success,
      false
    );

    assert.equal(
      validation.adminLoginSchema.safeParse({
        slug: 'valid-slug-123456',
        password: 'valid-password',
        extra: true,
      }).success,
      false
    );
  });
});

describe('2. Admin Authentication, Tokens & Cookies (src/lib/admin-auth.ts)', () => {
  beforeEach(() => {
    applyTestEnv();
    resetTestGlobals(createMockDb());
  });

  it('enforces minimum secret lengths and URL-safe ADMIN_PATH in isAdminConfigured()', () => {
    assert.equal(adminAuth.isAdminConfigured(), true);

    applyTestEnv({ AUTH_SECRET: 'too-short-secret' });
    assert.equal(adminAuth.isAdminConfigured(), false);

    applyTestEnv({ ADMIN_PASSWORD: 'shortpass' });
    assert.equal(adminAuth.isAdminConfigured(), false);

    applyTestEnv({ ADMIN_PATH: 'short-slug' });
    assert.equal(adminAuth.isAdminConfigured(), false);

    applyTestEnv({ ADMIN_PATH: 'invalid/slug/with/slashes' });
    assert.equal(adminAuth.isAdminConfigured(), false);

    applyTestEnv({ ADMIN_PATH: 'invalid slug with spaces' });
    assert.equal(adminAuth.isAdminConfigured(), false);

    applyTestEnv({ AUTH_SECRET: ' '.repeat(40) });
    assert.equal(adminAuth.isAdminConfigured(), false);
  });

  it('verifies slug and password safely across length mismatches and wrong inputs', () => {
    assert.equal(adminAuth.verifyAdminSlug(process.env.ADMIN_PATH ?? ''), true);
    assert.equal(adminAuth.verifyAdminSlug('wrong'), false);
    assert.equal(adminAuth.verifyAdminSlug(`${process.env.ADMIN_PATH}x`), false);

    assert.equal(adminAuth.verifyAdminPassword(process.env.ADMIN_PASSWORD ?? ''), true);
    assert.equal(adminAuth.verifyAdminPassword('short'), false);
    assert.equal(
      adminAuth.verifyAdminPassword('x'.repeat((process.env.ADMIN_PASSWORD ?? '').length)),
      false
    );
  });

  it('verifies 4-part tokens and rejects tampering, expiry, excessive exp, and malformed inputs', () => {
    const token = adminAuth.createAdminSessionToken();
    const parts = token.split('.');
    assert.equal(parts.length, 4);
    assert.equal(adminAuth.verifyAdminSessionToken(token), true);

    const [role, expStr, ver, sig] = parts as [string, string, string, string];
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    assert.equal(
      adminAuth.verifyAdminSessionToken(`${role}.${expStr}.${ver}.${tamperedSig}`),
      false
    );
    assert.equal(
      adminAuth.verifyAdminSessionToken(`user.${expStr}.${ver}.${sig}`),
      false
    );
    assert.equal(
      adminAuth.verifyAdminSessionToken(`${role}.1000.${ver}.${sig}`),
      false
    );
    assert.equal(
      adminAuth.verifyAdminSessionToken(`${role}.${Number(expStr) + 999999}.${ver}.${sig}`),
      false
    );
    assert.equal(
      adminAuth.verifyAdminSessionToken(`${role}.${expStr}.wrongver12345678.${sig}`),
      false
    );
    assert.equal(adminAuth.verifyAdminSessionToken(undefined), false);
    assert.equal(adminAuth.verifyAdminSessionToken('a.b.c'), false);
    assert.equal(adminAuth.verifyAdminSessionToken('x'.repeat(257)), false);
  });

  it('invalidates existing session tokens when AUTH_SECRET, ADMIN_PASSWORD, or ADMIN_PATH rotates', () => {
    const token = adminAuth.createAdminSessionToken();
    assert.equal(adminAuth.verifyAdminSessionToken(token), true);

    applyTestEnv({ ADMIN_PASSWORD: 'rotated-password-strong-5678' });
    assert.equal(adminAuth.verifyAdminSessionToken(token), false);

    applyTestEnv({ ADMIN_PATH: 'rotated-admin-slug-123456789' });
    assert.equal(adminAuth.verifyAdminSessionToken(token), false);

    applyTestEnv({ AUTH_SECRET: 'fedcba9876543210fedcba9876543210fedcba9876543210' });
    assert.equal(adminAuth.verifyAdminSessionToken(token), false);

    applyTestEnv({ AUTH_SECRET: undefined });
    assert.equal(adminAuth.verifyAdminSessionToken(token), false);
  });

  it('configures secure cookie attributes and cookie clearing options', () => {
    applyTestEnv({ NODE_ENV: 'production' });
    const opts = adminAuth.getAdminCookieOptions();
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.sameSite, 'lax');
    assert.equal(opts.secure, true);
    assert.equal(opts.path, '/');
    assert.equal(opts.maxAge, 60 * 60 * 8);

    const clearOpts = adminAuth.getAdminCookieClearOptions();
    assert.equal(clearOpts.value, '');
    assert.equal(clearOpts.maxAge, 0);
    assert.equal(clearOpts.httpOnly, true);
    assert.equal(clearOpts.secure, true);
  });
});

describe('3. Security Helpers (src/lib/security.ts)', () => {
  beforeEach(() => {
    security._resetRateLimitStore();
  });

  it('readBoundedJsonBody enforces Content-Type, byte limits, and object shape', async () => {
    const wrongType = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ ok: true }),
    });
    const resWrongType = await security.readBoundedJsonBody(wrongType, 1024);
    assert.equal(resWrongType.ok, false);
    if (!resWrongType.ok) assert.equal(resWrongType.response.status, 415);

    const oversized = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: 'a'.repeat(500) }),
    });
    const resOversized = await security.readBoundedJsonBody(oversized, 128);
    assert.equal(resOversized.ok, false);
    if (!resOversized.ok) assert.equal(resOversized.response.status, 413);

    const invalidJson = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    });
    const resInvalid = await security.readBoundedJsonBody(invalidJson, 1024);
    assert.equal(resInvalid.ok, false);
    if (!resInvalid.ok) assert.equal(resInvalid.response.status, 400);

    const arrayBody = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([1, 2, 3]),
    });
    const resArray = await security.readBoundedJsonBody(arrayBody, 1024);
    assert.equal(resArray.ok, false);
    if (!resArray.ok) assert.equal(resArray.response.status, 400);

    const valid = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ hello: 'world' }),
    });
    const resValid = await security.readBoundedJsonBody(valid, 1024);
    assert.equal(resValid.ok, true);
    if (resValid.ok) assert.deepEqual(resValid.data, { hello: 'world' });
  });

  it('verifySameOrigin rejects cross-site, origin mismatch, null origin, and proto mismatch', () => {
    const valid = makeJsonRequest('http://localhost:3000/api/orders', 'POST', {});
    assert.equal(security.verifySameOrigin(valid), null);

    const crossSite = makeJsonRequest('http://localhost:3000/api/orders', 'POST', {}, {
      'sec-fetch-site': 'cross-site',
    });
    assert.equal(security.verifySameOrigin(crossSite)?.status, 403);

    const badOrigin = makeJsonRequest('http://localhost:3000/api/orders', 'POST', {}, {
      origin: 'https://evil.example',
    });
    assert.equal(security.verifySameOrigin(badOrigin)?.status, 403);

    const nullOrigin = makeJsonRequest('http://localhost:3000/api/orders', 'POST', {}, {
      origin: 'null',
    });
    assert.equal(security.verifySameOrigin(nullOrigin)?.status, 403);

    const sameSiteNoOrigin = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        'sec-fetch-site': 'same-site',
      },
    });
    assert.equal(security.verifySameOrigin(sameSiteNoOrigin)?.status, 403);

    const protoMismatch = makeJsonRequest('https://app.example.com/api/orders', 'POST', {}, {
      host: 'app.example.com',
      'x-forwarded-host': 'app.example.com',
      'x-forwarded-proto': 'https',
      origin: 'http://app.example.com',
    });
    assert.equal(security.verifySameOrigin(protoMismatch)?.status, 403);

    const validForwarded = makeJsonRequest('https://app.example.com/api/orders', 'POST', {}, {
      host: 'internal:3000',
      'x-forwarded-host': 'app.example.com',
      'x-forwarded-proto': 'https',
      origin: 'https://app.example.com',
    });
    assert.equal(security.verifySameOrigin(validForwarded), null);
  });

  it('checkRateLimit enforces limits, emits 429 + Retry-After, and bounds memory', () => {
    for (let i = 0; i < 3; i += 1) {
      const r = security.checkRateLimit('test:key', 3, 60_000);
      assert.equal(r.allowed, true);
    }
    const blocked = security.checkRateLimit('test:key', 3, 60_000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds >= 1);

    const resp = security.rateLimitResponse(blocked.retryAfterSeconds);
    assert.equal(resp.status, 429);
    assert.equal(resp.headers.get('retry-after'), String(blocked.retryAfterSeconds));
    assert.equal(resp.headers.get('cache-control'), 'private, no-store, max-age=0');

    // Flood > 5000 unique keys to verify bounded store does not throw or leak unboundedly
    for (let i = 0; i < 5100; i += 1) {
      const r = security.checkRateLimit(`flood:${i}`, 5, 60_000);
      assert.equal(r.allowed, true);
    }
  });
});

describe('4. Public Orders API Security & PII Minimization (/api/orders)', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    applyTestEnv();
    security._resetRateLimitStore();
    db = createMockDb({
      orders: [{ id: 1, name: 'Jordan Lee', shirtNumber: 7, size: 'L', paid: true }],
      submissionsOpen: true,
    });
    resetTestGlobals(db);
  });

  it('GET /api/orders omits id and paid and sets no-store headers', async () => {
    const res = await publicOrdersRoute.GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
    const data = await res.json();
    assert.equal(data.orders.length, 1);
    assert.equal('id' in data.orders[0], false);
    assert.equal('paid' in data.orders[0], false);
    assert.equal(data.orders[0].name, 'Jordan Lee');
    assert.equal(data.orders[0].shirtNumber, 7);
  });

  it('POST /api/orders rejects mass assignment, omits id/paid in response, and returns 409 on duplicate', async () => {
    const massAssignRes = await publicOrdersRoute.POST(
      makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
        name: 'Taylor Kim',
        shirtNumber: 15,
        size: 'M',
        paid: true,
      })
    );
    assert.equal(massAssignRes.status, 400);

    const createRes = await publicOrdersRoute.POST(
      makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
        name: 'Taylor Kim',
        shirtNumber: 15,
        size: 'M',
      })
    );
    assert.equal(createRes.status, 201);
    assert.equal(createRes.headers.get('cache-control'), 'private, no-store, max-age=0');
    const createBody = await createRes.json();
    assert.equal('id' in createBody.order, false);
    assert.equal('paid' in createBody.order, false);
    assert.equal(createBody.order.shirtNumber, 15);

    const dupRes = await publicOrdersRoute.POST(
      makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
        name: 'Another Person',
        shirtNumber: 15,
        size: 'L',
      })
    );
    assert.equal(dupRes.status, 409);
  });

  it('POST /api/orders enforces atomic lock (403), cross-origin (403), rate limit (429), and safe 500', async () => {
    const crossOrigin = await publicOrdersRoute.POST(
      makeJsonRequest(
        'http://localhost:3000/api/orders',
        'POST',
        { name: 'Cross Site', shirtNumber: 18, size: 'M' },
        { origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site' }
      )
    );
    assert.equal(crossOrigin.status, 403);

    db.state.submissionsOpen = false;
    const lockedRes = await publicOrdersRoute.POST(
      makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
        name: 'Locked Entry',
        shirtNumber: 20,
        size: 'M',
      })
    );
    assert.equal(lockedRes.status, 403);

    db.state.submissionsOpen = true;
    db.state.failNextWith = new Error('postgres://user:supersecret@neon.tech/db');
    const errRes = await publicOrdersRoute.POST(
      makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
        name: 'Error Test',
        shirtNumber: 21,
        size: 'M',
      })
    );
    assert.equal(errRes.status, 500);
    const errText = await errRes.text();
    assert.equal(errText.includes('supersecret'), false);
    assert.equal(errText.includes('postgres://'), false);

    // Exhaust remaining rate limit for same IP (2 valid/error hits already recorded above: locked + err = 2, limit = 10)
    for (let i = 0; i < 8; i += 1) {
      await publicOrdersRoute.POST(
        makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
          name: `Runner ${i}`,
          shirtNumber: 30 + i,
          size: 'S',
        })
      );
    }
    const rateLimitedRes = await publicOrdersRoute.POST(
      makeJsonRequest('http://localhost:3000/api/orders', 'POST', {
        name: 'Blocked Runner',
        shirtNumber: 45,
        size: 'S',
      })
    );
    assert.equal(rateLimitedRes.status, 429);
    assert.ok(Number(rateLimitedRes.headers.get('retry-after')) >= 1);
  });
});

describe('5. Admin Auth & Protected Routes (/api/admin/**)', () => {
  let db: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    applyTestEnv();
    security._resetRateLimitStore();
    db = createMockDb({
      orders: [{ id: 10, name: 'Morgan Gray', shirtNumber: 11, size: 'M', paid: false }],
      submissionsOpen: true,
    });
    resetTestGlobals(db);
  });

  it('rejects unauthenticated and forged-session requests across all admin routes with 401 & no-store', async () => {
    const responses = await Promise.all([
      adminOrdersRoute.GET(),
      adminOrdersRoute.POST(
        makeJsonRequest('http://localhost:3000/api/admin/orders', 'POST', {
          name: 'Bypass',
          shirtNumber: 33,
          size: 'L',
        })
      ),
      adminOrderIdRoute.PATCH(
        makeJsonRequest('http://localhost:3000/api/admin/orders/10', 'PATCH', { paid: true }),
        { params: Promise.resolve({ id: '10' }) }
      ),
      adminOrderIdRoute.DELETE(
        makeJsonRequest('http://localhost:3000/api/admin/orders/10', 'DELETE'),
        { params: Promise.resolve({ id: '10' }) }
      ),
      adminSettingsRoute.PATCH(
        makeJsonRequest('http://localhost:3000/api/admin/settings', 'PATCH', {
          submissionsOpen: false,
        })
      ),
    ]);

    for (const res of responses) {
      assert.equal(res.status, 401);
      assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0');
    }

    globalThis.__TEST_COOKIES__?.set(adminAuth.ADMIN_COOKIE_NAME, 'admin.9999999999.badver.forged');
    const forgedRes = await adminOrdersRoute.GET();
    assert.equal(forgedRes.status, 401);
  });

  it('login returns uniform 401 for bad slug vs bad password, rate limits brute-force, and sets cookie', async () => {
    const badSlug = await adminLoginRoute.POST(
      makeJsonRequest('http://localhost:3000/api/admin/login', 'POST', {
        slug: 'wrong-slug-123456789',
        password: process.env.ADMIN_PASSWORD,
      })
    );
    const badPass = await adminLoginRoute.POST(
      makeJsonRequest('http://localhost:3000/api/admin/login', 'POST', {
        slug: process.env.ADMIN_PATH,
        password: 'wrong-password-12345',
      })
    );
    assert.equal(badSlug.status, 401);
    assert.equal(badPass.status, 401);
    assert.deepEqual(await badSlug.json(), await badPass.json());

    // 3 more failed attempts hit the 5/15m per-IP limit
    for (let i = 0; i < 3; i += 1) {
      await adminLoginRoute.POST(
        makeJsonRequest('http://localhost:3000/api/admin/login', 'POST', {
          slug: process.env.ADMIN_PATH,
          password: `wrong-attempt-${i}`,
        })
      );
    }
    const rateLimited = await adminLoginRoute.POST(
      makeJsonRequest('http://localhost:3000/api/admin/login', 'POST', {
        slug: process.env.ADMIN_PATH,
        password: process.env.ADMIN_PASSWORD,
      })
    );
    assert.equal(rateLimited.status, 429);
    assert.ok(Number(rateLimited.headers.get('retry-after')) >= 1);

    // Different IP succeeds and logout clears cookie
    const okLogin = await adminLoginRoute.POST(
      makeJsonRequest(
        'http://localhost:3000/api/admin/login',
        'POST',
        { slug: process.env.ADMIN_PATH, password: process.env.ADMIN_PASSWORD },
        { 'x-forwarded-for': '203.0.113.55' }
      )
    );
    assert.equal(okLogin.status, 200);
    assert.equal(okLogin.headers.get('cache-control'), 'private, no-store, max-age=0');
    const token = parseSetCookieValue(
      okLogin.headers.get('set-cookie'),
      adminAuth.ADMIN_COOKIE_NAME
    );
    assert.ok(token);
    assert.equal(adminAuth.verifyAdminSessionToken(token), true);

    const logoutCrossOrigin = await adminLogoutRoute.POST(
      makeJsonRequest(
        'http://localhost:3000/api/admin/logout',
        'POST',
        undefined,
        { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }
      )
    );
    assert.equal(logoutCrossOrigin.status, 403);

    const logoutOk = await adminLogoutRoute.POST(
      makeJsonRequest('http://localhost:3000/api/admin/logout', 'POST')
    );
    assert.equal(logoutOk.status, 200);
    assert.match(logoutOk.headers.get('set-cookie') ?? '', /Max-Age=0/i);
  });

  it('rejects invalid/overflow order IDs with 400 and performs safe admin CRUD when authenticated', async () => {
    setAdminSessionCookie();

    for (const badId of ['0', '-1', '1.5', '1e2', ' 1 ', '2147483648', 'abc']) {
      const res = await adminOrderIdRoute.PATCH(
        makeJsonRequest(`http://localhost:3000/api/admin/orders/${badId}`, 'PATCH', {
          paid: true,
        }),
        { params: Promise.resolve({ id: badId }) }
      );
      assert.equal(res.status, 400, `Expected 400 for id=${JSON.stringify(badId)}`);
    }

    const patchPaid = await adminOrderIdRoute.PATCH(
      makeJsonRequest('http://localhost:3000/api/admin/orders/10', 'PATCH', { paid: true }),
      { params: Promise.resolve({ id: '10' }) }
    );
    assert.equal(patchPaid.status, 200);
    assert.equal((await patchPaid.json()).order.paid, true);

    const settingsRes = await adminSettingsRoute.PATCH(
      makeJsonRequest('http://localhost:3000/api/admin/settings', 'PATCH', {
        submissionsOpen: false,
      })
    );
    assert.equal(settingsRes.status, 200);
    assert.equal((await settingsRes.json()).submissionsOpen, false);

    const delRes = await adminOrderIdRoute.DELETE(
      makeJsonRequest('http://localhost:3000/api/admin/orders/10', 'DELETE'),
      { params: Promise.resolve({ id: '10' }) }
    );
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).deletedId, 10);
  });
});

describe('6. Frontend CSV Injection & Strict Number Helpers', () => {
  it('sanitizeCsvCell & buildOrdersCsv neutralize formula injection payloads', () => {
    assert.equal(sanitizeCsvCell('=CMD("calc")'), '"\'=CMD(""calc"")"');
    assert.equal(sanitizeCsvCell('+1+1'), '"\'+1+1"');
    assert.equal(sanitizeCsvCell('-1+1'), '"\'-1+1"');
    assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), '"\'@SUM(A1:A2)"');
    assert.equal(sanitizeCsvCell('\t=1+1'), '"\'\t=1+1"');
    assert.equal(sanitizeCsvCell('\r=1+1'), '"\'\r=1+1"');
    assert.equal(sanitizeCsvCell('  =1+1'), '"\'  =1+1"');
    assert.equal(sanitizeCsvCell('Alex, "Ace"'), '"Alex, ""Ace"""');

    const csv = buildOrdersCsv([
      {
        id: 1,
        name: '=HYPERLINK("http://evil.example","Click")',
        shirtNumber: 7,
        size: 'L',
        paid: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    assert.ok(csv.includes('"\'=HYPERLINK(""http://evil.example"",""Click"")"'));
  });

  it('parseStrictShirtNumber prevents empty-to-zero coercion and invalid strings', () => {
    assert.equal(parseStrictShirtNumber(''), null);
    assert.equal(parseStrictShirtNumber('   '), null);
    assert.equal(parseStrictShirtNumber('-1'), null);
    assert.equal(parseStrictShirtNumber('100'), null);
    assert.equal(parseStrictShirtNumber('12.5'), null);
    assert.equal(parseStrictShirtNumber('1e2'), null);
    assert.equal(parseStrictShirtNumber('abc'), null);

    assert.equal(parseStrictShirtNumber('0'), 0);
    assert.equal(parseStrictShirtNumber('00'), 0);
    assert.equal(parseStrictShirtNumber('07'), 7);
    assert.equal(parseStrictShirtNumber('99'), 99);
  });
});

describe('7. Proxy Security Headers & CSP (src/proxy.ts)', () => {
  it('emits strict CSP with nonce and standard headers on public /', () => {
    const req = new NextRequest('https://shirt-roster.vercel.app/', {
      headers: { 'x-forwarded-proto': 'https' },
    });
    const res = proxy(req);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    assert.match(csp, /style-src 'self' 'nonce-[^']+'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /upgrade-insecure-requests/);
    assert.equal(csp.includes("'unsafe-eval'"), false);

    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=63072000/);
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('x-robots-tag'), null);
  });

  it('emits no-referrer, noindex, and no-store on admin slug & /api/admin/*', () => {
    const adminPageReq = new NextRequest('https://shirt-roster.vercel.app/secret-admin-slug-999');
    const adminPageRes = proxy(adminPageReq);
    assert.equal(adminPageRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(adminPageRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(adminPageRes.headers.get('cache-control'), 'private, no-store, max-age=0');

    const publicApiReq = new NextRequest('https://shirt-roster.vercel.app/api/orders');
    const publicApiRes = proxy(publicApiReq);
    assert.equal(
      publicApiRes.headers.get('content-security-policy'),
      "default-src 'none'; frame-ancestors 'none'"
    );
    assert.equal(publicApiRes.headers.get('cache-control'), 'private, no-store, max-age=0');

    const adminApiReq = new NextRequest('https://shirt-roster.vercel.app/api/admin/orders');
    const adminApiRes = proxy(adminApiReq);
    assert.equal(
      adminApiRes.headers.get('content-security-policy'),
      "default-src 'none'; frame-ancestors 'none'"
    );
    assert.equal(adminApiRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(adminApiRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(adminApiRes.headers.get('cache-control'), 'private, no-store, max-age=0');
  });
});
