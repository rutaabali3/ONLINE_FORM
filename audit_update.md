# Security Audit & Remediation Report (`shirt-roster`)

**Project:** `shirt-roster` (Next.js 16.5.1 App Router, React 19, Drizzle ORM `0.45.4`, Neon PostgreSQL, Zod `4.6.7`)  
**Audit Date:** 2026-12-14  
**Status:** Phase 1 Read-Only Audit, Phase 2 Remediation, and Phase 3 Automated & Live Verification Complete

---

## 1. Executive Summary & Scope

A full-stack security audit and hardening pass was performed across the `shirt-roster` application covering three domains:

1. **Authentication, API & Database Security:** Session management, timing-safe secret comparison, route authorization, rate limiting, CSRF/origin validation, input validation, race conditions, and Drizzle/PostgreSQL query safety (`src/lib/admin-auth.ts`, `src/lib/security.ts`, `src/lib/validation.ts`, `src/lib/orders.ts`, `src/db/index.ts`, `src/db/schema.ts`, `src/app/api/**`).
2. **Frontend, SSR/RSC & Client-Side Security:** Public vs. admin data serialization boundaries, XSS/CSV formula injection, admin bundle separation, session-expiry handling, and strict input parsing (`src/app/page.tsx`, `src/app/[adminSlug]/page.tsx`, `src/app/layout.tsx`, `src/components/PublicRosterClient.tsx`, `src/components/AdminRosterClient.tsx`, `src/components/AdminLoginClient.tsx`).
3. **Infrastructure, HTTP Headers & Supply-Chain Security:** `npm audit` dependency posture, HTTP security headers and nonced CSP, environment/secret hygiene, and build/lint configuration (`package.json`, `next.config.ts`, `src/proxy.ts`, `.env.example`, `.gitignore`, `drizzle.config.ts`, `eslint.config.mjs`, `tsconfig.json`).

Across all three domains, **5 High**, **9 Medium**, and **6 Low** findings were identified and remediated (with dev-only dependency/environment advisories and distributed serverless considerations documented under Residual Risks).

---

## 2. Verification & Test Results

All checks were executed after the final Phase 2 edits against the codebase and a built production server:

| Check | Command | Result |
| :--- | :--- | :--- |
| TypeScript Type Check | `npx tsc --noEmit` | **PASS** (exit 0) |
| ESLint Check | `npm run lint` | **PASS** (exit 0) |
| Production Dependency Audit | `npm audit --omit=dev` | **PASS** (exit 0, `found 0 vulnerabilities`) |
| Production Build | `npm run build` | **PASS** (exit 0, Next.js 16.5.1 Turbopack) |
| Automated Security Suite | `node --test --import ./tests/register-hooks.mjs tests/security.test.ts` | **PASS** (**7 suites, 21 tests: 21 passed, 0 failed, 0 skipped**) |
| Static DOM/Style Sink Scan | Scan of `src/` for `style={{`, `dangerouslySetInnerHTML`, `innerHTML` | **PASS** (0 matches) |

### Automated Security Test Coverage (`tests/security.test.ts`)
1. **Input Validation & Mass Assignment (`src/lib/validation.ts`):** `normalizeName` whitespace/control/`\u0000`/zero-width/bidi rejection; strict `shirtNumber` (`0..99` rejecting `null`, `""`, `"   "`, `false`, `true`, `[]`, `{}`, `-1`, `100`, `12.5`, `NaN`, `"1e2"`); `.strict()` rejecting extra keys across all schemas.
2. **Admin Auth, Tokens & Cookies (`src/lib/admin-auth.ts`):** Minimum trimmed lengths and URL-safe `ADMIN_PATH` checks; timing-safe `verifyAdminSlug` / `verifyAdminPassword`; 4-part HMAC token signing/expiry/tampering checks; immediate token invalidation upon `ADMIN_PASSWORD`, `ADMIN_PATH`, or `AUTH_SECRET` rotation; `HttpOnly`/`SameSite=Lax`/`Secure` (in production)/8h `maxAge` cookie options and `Max-Age=0` clear options.
3. **Security Helpers (`src/lib/security.ts`):** `readBoundedJsonBody` (`415` wrong `Content-Type`, `413` oversized body, `400` malformed/array JSON); `verifySameOrigin` (`403` on `Sec-Fetch-Site: cross-site`, `same-site` without `Origin`, mismatched/`null` `Origin`, forwarded proto mismatch); sliding-window `checkRateLimit` + `429` `Retry-After` + bounded 5,000-key LRU eviction under `>5,100` keys.
4. **Public Orders API (`src/app/api/orders/route.ts`):** `GET` and `POST` omit `id` and `paid` and return `Cache-Control: private, no-store, max-age=0`; mass assignment rejected (`400`); duplicate `shirtNumber` (`23505`) returns `409`; atomic lock (`submissionsOpen=false`) returns `403`; cross-origin `POST` returns `403`; IP rate limit triggers `429` after 10 requests; DB errors return generic `500`.
5. **Admin APIs (`src/app/api/admin/**`):** Unauthenticated and forged-token requests return `401` with `no-store`; `POST /api/admin/login` returns uniform `401 { error: 'Invalid credentials.' }` for bad slug and bad password and rate-limits after 5 attempts (`429`); cross-origin logout returns `403` and valid logout clears cookie (`Max-Age=0`); invalid/overflow IDs (`0`, `-1`, `1.5`, `1e2`, `' 1 '`, `2147483648`, `'abc'`) return `400`; authenticated payment toggle, settings lock, and deletion succeed.
6. **Frontend Helpers (`AdminRosterClient.tsx`, `PublicRosterClient.tsx`):** `sanitizeCsvCell` and `buildOrdersCsv` neutralize `=`, `+`, `-`, `@`, `\t`, `\r`, and leading-space formula prefixes; `parseStrictShirtNumber` rejects `""`, `"   "`, `"-1"`, `"100"`, `"12.5"`, `"1e2"`, `"abc"`.
7. **Proxy Security Headers (`src/proxy.ts`):** Per-request nonce CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security`, `Permissions-Policy`, `Referrer-Policy`, `X-Robots-Tag`, and `Cache-Control: private, no-store, max-age=0`.

### Live Production Runtime Verification (`next start` on Ephemeral Local Port)
- `GET /` (`200`): `x-powered-by` absent; `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, `Strict-Transport-Security`, `Referrer-Policy: strict-origin-when-cross-origin`; CSP nonce matched all 10 rendered `<script>` tags (`0` un-nonced inline scripts, `0` inline `style=` attributes, `0` `<style>` tags, `1` `'self'` stylesheet link).
- `GET /nonexistent-admin-slug-probe` (`404`): `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store, max-age=0`.
- `GET /api/orders` (`200`): `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cache-Control: private, no-store, max-age=0`, response order objects contain only `['name', 'shirtNumber', 'size', 'createdAt']`.
- `GET /api/admin/orders` (`401`): `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store, max-age=0`, `{ error: 'Unauthorized.' }`.
- `POST /api/admin/login`: Same-origin invalid credentials returned `401 { error: 'Invalid credentials.' }` (`no-store`); cross-origin request returned `403 { error: 'Cross-origin requests are not allowed.' }`.

---

## 3. Detailed Findings & Implemented Solutions

### High Severity

#### H1. Unauthenticated Roster Exhaustion & Missing Rate Limiting on `POST /api/orders`
- **Vulnerability:** `POST /api/orders` was unauthenticated and lacked IP rate limiting or throttling while `shirt_orders.shirt_number` is `UNIQUE` and constrained to `0..99` (100 total slots). `GET /api/orders` (`force-dynamic`) also queried Neon unthrottled.
- **Impact:** An unauthenticated actor could claim all 100 jersey numbers (`0`–`99`) in seconds with junk/offensive names, causing complete Denial of Service for legitimate participants.
- **Affected Files / Symbols:** `src/app/api/orders/route.ts` (`POST`), `src/db/schema.ts` (`shirtOrders`)
- **Implemented Solution:** Added sliding-window per-IP rate limiting (`checkRateLimit`, `PUBLIC_ORDER_RATE_LIMIT = 10` per `15 * 60 * 1000` ms) returning `429` with `Retry-After` via `rateLimitResponse()`, paired with same-origin enforcement and bounded JSON body reading (`4096` bytes).
- **Verification:** Verified in `tests/security.test.ts` (Suite 4: 10 requests succeed/process, 11th triggers `429` with `Retry-After`).

#### H2. Missing Brute-Force Protection & Slug/Password Enumeration Oracle on Admin Login
- **Vulnerability:** `POST /api/admin/login` had no rate limiting or backoff, and returned distinct responses for an invalid slug (`404 { error: 'Not found.' }`) versus a valid slug with an invalid password (`401 { error: 'Incorrect admin password.' }`).
- **Impact:** Attackers could enumerate `ADMIN_PATH` independently of `ADMIN_PASSWORD` and run unlimited online brute-force attempts against `ADMIN_PASSWORD`.
- **Affected Files / Symbols:** `src/app/api/admin/login/route.ts` (`POST`), `src/app/[adminSlug]/page.tsx` (`SecretAdminPage`), `src/components/AdminLoginClient.tsx`
- **Implemented Solution:** Added per-IP (`LOGIN_IP_LIMIT = 5` / 15 min) and global (`LOGIN_GLOBAL_LIMIT = 30` / 15 min) rate limits via `checkRateLimit()`, evaluated both `verifyAdminSlug()` and `verifyAdminPassword()` without short-circuiting, and returned a uniform `401 { error: 'Invalid credentials.' }` for invalid slugs, passwords, or malformed login schemas.
- **Verification:** Verified in `tests/security.test.ts` (Suite 5: identical `401` on bad slug and bad password; `429` after 5 failed attempts) and live `next start` `POST /api/admin/login`.

#### H3. CSV / Spreadsheet Formula Injection in Admin Export
- **Vulnerability:** `exportCsv()` in `AdminRosterClient.tsx` quoted `o.name` (`"${o.name.replace(/"/g, '""')}"`) without neutralizing leading formula trigger characters (`=`, `+`, `-`, `@`, `\t`, `\r`), while `normalizeName()` permitted unauthenticated users to submit names starting with those characters via `POST /api/orders`.
- **Impact:** Opening an exported `.csv` in Excel, Google Sheets, or LibreOffice Calc could execute attacker-controlled spreadsheet formulas.
- **Affected Files / Symbols:** `src/components/AdminRosterClient.tsx` (`sanitizeCsvCell`, `buildOrdersCsv`, `exportCsv`)
- **Implemented Solution:** Added exported `sanitizeCsvCell()` and `buildOrdersCsv()` helpers used by `exportCsv()`, normalizing CRLF and prefixing any cell matching `/^[\t\r\n ]*[=+\-@\t\r]/` with a single quote (`'`) prior to RFC-4180 quoting.
- **Verification:** Verified in `tests/security.test.ts` (Suite 6: `=`, `+`, `-`, `@`, `\t`, `\r`, and leading-space formula payloads properly neutralized and quoted).

#### H4. `zod@3.25.76` Memory Exhaustion DoS Vulnerability (`GHSA-mrhx-c7xc-m3w5`)
- **Vulnerability:** `npm audit` flagged production dependency `zod@3.25.76` with High severity advisory `GHSA-mrhx-c7xc-m3w5` (CVSS 7.5, CWE-770 memory exhaustion on constrained collections, affecting `<4.6.6`), used directly on unauthenticated `POST /api/orders`.
- **Impact:** Crafted payloads could cause excessive memory/CPU usage during request validation.
- **Affected Files / Symbols:** `package.json`, `package-lock.json`, `src/lib/validation.ts`
- **Implemented Solution:** Upgraded `zod` to `^4.6.7` (`4.6.7` installed) and updated `src/lib/validation.ts` error definitions for Zod v4 (`{ error: ... }`), combined with hard byte-size caps on incoming JSON bodies (`readBoundedJsonBody`).
- **Verification:** `npm audit --omit=dev` reports `0 vulnerabilities`; `npx tsc --noEmit` and Suite 1 of `tests/security.test.ts` pass against `zod@4.6.7`.

#### H5. Missing HTTP Security Headers (CSP, HSTS, Framing, Content-Type, Referrer, Permissions)
- **Vulnerability:** `next.config.ts` only configured `poweredByHeader: false`, with no `proxy.ts`/`middleware.ts` or `headers()` rules emitting `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Strict-Transport-Security`, `Referrer-Policy`, or `Permissions-Policy`.
- **Impact:** Left the application without browser defense-in-depth against XSS, clickjacking, MIME sniffing, protocol downgrade, or `Referer` leakage of the secret `ADMIN_PATH` slug.
- **Affected Files / Symbols:** `src/proxy.ts` (`proxy`, `buildPageCsp`, `config`), `next.config.ts` (`headers`, `poweredByHeader`, `images`)
- **Implemented Solution:** Added Next.js 16 `src/proxy.ts` (and static fallback headers in `next.config.ts`) setting:
  - Per-request nonced CSP on pages (`default-src 'self'; script-src 'self' 'nonce-<nonce>' 'strict-dynamic'; style-src 'self' 'nonce-<nonce>'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, plus `upgrade-insecure-requests` on HTTPS) and `default-src 'none'; frame-ancestors 'none'` on `/api/*`.
  - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, and `Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()`.
  - `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, and `Cache-Control: private, no-store, max-age=0` on `/api/admin/*` and non-root slug routes; `Referrer-Policy: strict-origin-when-cross-origin` on `/` and `/api/orders`.
- **Verification:** Verified in `tests/security.test.ts` (Suite 7) and live `next start` header/HTML inspection across `/`, `/api/orders`, `/api/admin/orders`, and slug routes.

---

### Medium Severity

#### M1. Stateless Admin Session Tokens Without Secret-Rotation Binding & Long 7-Day TTL
- **Vulnerability:** `createAdminSessionToken()` generated `admin.${exp}.${sig}` with a 7-day TTL and no credential/version binding; `POST /api/admin/logout` only expired the client cookie.
- **Impact:** Captured cookies remained valid for up to 7 days even if `ADMIN_PASSWORD` or `ADMIN_PATH` was rotated.
- **Affected Files / Symbols:** `src/lib/admin-auth.ts` (`SESSION_TTL_SECONDS`, `getCredentialsVersion`, `createAdminSessionToken`, `verifyAdminSessionToken`)
- **Implemented Solution:** Reduced `SESSION_TTL_SECONDS` from 7 days to 8 hours (`28800`), added `ver` (16-char truncated HMAC-SHA256 of `${adminPath}\0${adminPassword}` keyed by `AUTH_SECRET`) to `admin.${exp}.${ver}.${sig}`, and enforced upper-bound `exp` sanity and `token.length <= 256` checks.
- **Verification:** Verified in `tests/security.test.ts` (Suite 2: rotating `ADMIN_PASSWORD`, `ADMIN_PATH`, or `AUTH_SECRET` immediately invalidates existing tokens).

#### M2. Missing `Origin` & `Content-Type: application/json` Enforcement on Mutating API Routes
- **Vulnerability:** Mutating endpoints called `request.json()` without checking `Origin`/`Referer`/`Sec-Fetch-Site` or requiring `Content-Type: application/json` (`DELETE` and `logout` read no body). Cross-origin `text/plain` `fetch` requests bypass CORS preflight while still being parsed by `request.json()`.
- **Impact:** Weakened CSRF defense-in-depth on admin routes and allowed third-party sites to forge unauthenticated `POST /api/orders` submissions from visitors' browsers.
- **Affected Files / Symbols:** `src/lib/security.ts` (`verifySameOrigin`, `readBoundedJsonBody`), all mutating handlers in `src/app/api/**`, `src/components/PublicRosterClient.tsx`, `src/components/AdminRosterClient.tsx`, `src/components/AdminLoginClient.tsx`
- **Implemented Solution:** Added `verifySameOrigin()` (blocking `Sec-Fetch-Site: cross-site`, `same-site` without `Origin`, and `Origin`/`Referer` host or `x-forwarded-proto` mismatches with `403`) and enforced `Content-Type: application/json` in `readBoundedJsonBody()` (`415`), while sending `X-Requested-With: XMLHttpRequest` from client callers.
- **Verification:** Verified in `tests/security.test.ts` (Suites 3, 4, 5) and live `next start` cross-origin `POST /api/admin/login` (`403`).

#### M3. Insufficient `name` Sanitization (Control/Null Characters, Zero-Width & Bidi Spoofing)
- **Vulnerability:** `normalizeName()` only ran `.trim().replace(/\s+/g, ' ')`, allowing `\u0000` null bytes, ASCII control chars, zero-width characters, and Unicode bidi overrides (`\u202E`).
- **Impact:** `\u0000` triggered PostgreSQL UTF-8 `0x00` `500` errors, while zero-width/bidi characters allowed visual spoofing and bypassing the 2-character minimum.
- **Affected Files / Symbols:** `src/lib/validation.ts` (`DISALLOWED_NAME_CHARS_RE`, `normalizeName`, `nameSchema`)
- **Implemented Solution:** Updated `normalizeName()` to strip C0/DEL/C1 control chars, zero-width chars, and bidi overrides (`[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]`), updated `nameSchema` to reject inputs containing those characters (`400`) and require at least 2 non-space characters (`<= 40` normalized).
- **Verification:** Verified in `tests/security.test.ts` (Suite 1).

#### M4. Missing API Request Body Size Limits & Explicit `Cache-Control: no-store`
- **Vulnerability:** API routes called `await request.json()` without bounding raw body bytes, and API JSON responses omitted explicit `Cache-Control: private, no-store, max-age=0` headers and `force-dynamic` on several admin endpoints.
- **Impact:** Oversized JSON payloads could be buffered before Zod rejection; proxies/browsers lacked explicit `no-store` directives on sensitive admin JSON.
- **Affected Files / Symbols:** `src/lib/security.ts` (`readBoundedJsonBody`, `jsonNoStore`, `withNoStoreHeaders`), `src/app/api/**`, `src/proxy.ts`
- **Implemented Solution:** Added streaming byte-limited `readBoundedJsonBody()` (`2048` bytes on login/settings, `4096` bytes on order routes; rejects `413` before full buffering), added `export const dynamic = 'force-dynamic'` to all route handlers, and returned `jsonNoStore()` (`Cache-Control: private, no-store, max-age=0`) on all API responses.
- **Verification:** Verified in `tests/security.test.ts` (Suites 3, 4, 5) and live `next start` response headers on `/api/orders`, `/api/admin/orders`, and `/api/admin/login`.

#### M5. Missing Minimum Entropy/Length Checks on `ADMIN_PATH`, `ADMIN_PASSWORD`, and `AUTH_SECRET`
- **Vulnerability:** `isAdminConfigured()` only checked `Boolean(...)`, accepting short or whitespace-only environment variables, and `.env.example` lacked length/format guidance.
- **Impact:** Misconfigured environments with weak or whitespace secrets would silently permit admin authentication and cookie signing.
- **Affected Files / Symbols:** `src/lib/admin-auth.ts` (`getConfiguredSecrets`, `isAdminConfigured`), `.env.example`
- **Implemented Solution:** Enforced trimmed minimum lengths and URL-safe format in `getConfiguredSecrets()` (`ADMIN_PATH >= 16` matching `/^[A-Za-z0-9._~-]+$/`, `ADMIN_PASSWORD >= 12`, `AUTH_SECRET >= 32`) and documented generation/length requirements in `.env.example` (without touching `.env.local`).
- **Verification:** Verified in `tests/security.test.ts` (Suite 2) and boolean-only check against `.env.local`.

#### M6. Missing 401 Session-Expiry Handling, Error Recovery, and Logout Cleanup in Admin UI
- **Vulnerability:** Authenticated fetches in `AdminRosterClient.tsx` did not clear client state or redirect to login on `401`, several fetches lacked `try/catch` or in-flight guards (`toggleSubmissionsLock`), `handleLogin()` set `authenticated(true)` even if state loading failed, and `handleLogout()` ignored failed responses and omitted `router.refresh()`.
- **Impact:** Expired sessions left admin roster/payment data on screen; failed logouts could appear signed out while cookies remained valid.
- **Affected Files / Symbols:** `src/components/AdminRosterClient.tsx` (`adminFetch`, `clearSensitiveState`, `handleLogout`, `toggleSubmissionsLock`)
- **Implemented Solution:** Centralized authenticated requests in `adminFetch()` (`cache: 'no-store'`, `try/catch`), clearing `orders` and all edit/add/filter states (`clearSensitiveState()`) and calling `router.refresh()` on `401` or verified logout; added `togglingLock` and `loggingOut` in-flight guards.
- **Verification:** `npx tsc --noEmit`, `npm run lint`, and `npm run build` pass.

#### M7. Missing `robots` `noindex` Metadata & Pre-Auth Admin Slug/Editor Bundle Separation
- **Vulnerability:** `src/app/[adminSlug]/page.tsx` lacked `robots` `noindex` metadata and always rendered `AdminRosterClient`, shipping the full admin editor JS bundle to unauthenticated visitors.
- **Impact:** Increased surface exposure of admin editor logic/endpoints and potential search indexing of the secret URL if leaked.
- **Affected Files / Symbols:** `src/app/[adminSlug]/page.tsx` (`metadata`, `SecretAdminPage`), `src/components/AdminLoginClient.tsx` (new)
- **Implemented Solution:** Added `robots: { index: false, follow: false, nocache: true }` metadata to `src/app/[adminSlug]/page.tsx` and split the login form into `AdminLoginClient.tsx`, rendering `AdminRosterClient` only when `isAdminAuthenticated()` returns `true` and calling `router.refresh()` upon login.
- **Verification:** `npx tsc --noEmit`, `npm run build`, and live `next start` header verification (`X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`).

#### M8. Empty/Invalid Input Coercion (`""` / `null` / `false` -> `0`) in Zod & Admin UI
- **Vulnerability:** `z.coerce.number()` in `validation.ts` coerced `null`, `""`, `"   "`, `false`, and `[]` to `0` (`MIN_SHIRT_NUMBER`), and `AdminRosterClient.tsx` passed `Number(editNumber)` / `Number(addNumber)` directly without `required` on the inline edit number input.
- **Impact:** Malformed payloads or cleared edit fields silently claimed or reassigned jersey `#00`.
- **Affected Files / Symbols:** `src/lib/validation.ts` (`shirtNumberSchema`), `src/components/PublicRosterClient.tsx` (`parseStrictShirtNumber`), `src/components/AdminRosterClient.tsx` (`saveEdit`, `handleAdminAdd`)
- **Implemented Solution:** Replaced `z.coerce.number()` with strict integer / `/^\d+$/` validation (`0..99`) in `shirtNumberSchema`, exported `parseStrictShirtNumber()` from `PublicRosterClient.tsx` and enforced it in `AdminRosterClient.tsx` alongside `required` on the inline edit input.
- **Verification:** Verified in `tests/security.test.ts` (Suites 1 & 6).

#### M9. Broken & Unpinned `lint` Script (`package.json`)
- **Vulnerability:** `package.json` defined `"lint": "eslint ."`, but `eslint` and `eslint-config-next` were missing from `devDependencies` and no ESLint configuration existed, causing `npm run lint` to fail.
- **Impact:** Automated code quality and Next.js security lint checks could not run locally or in CI.
- **Affected Files / Symbols:** `package.json`, `package-lock.json`, `eslint.config.mjs` (new)
- **Implemented Solution:** Installed pinned `eslint@^9.39.5` and `eslint-config-next@16.5.1` and created `eslint.config.mjs`.
- **Verification:** `npm run lint` passes with exit code 0.

---

### Low Severity

#### L1. `safeCompare` Timing Side-Channel on Length Mismatch & Unbounded Login Inputs
- **Vulnerability:** `safeCompare(a, b)` ran `timingSafeEqual(bufA, bufA)` on attacker-controlled `bufA` when lengths differed, leaking length equality via timing, and `/api/admin/login` did not bound `slug`/`password` lengths.
- **Impact:** Theoretical timing oracle on `ADMIN_PATH`/`ADMIN_PASSWORD` length; oversized strings passed to comparison.
- **Affected Files / Symbols:** `src/lib/admin-auth.ts` (`safeCompare`, `COMPARE_KEY`), `src/lib/validation.ts` (`adminLoginSchema`)
- **Implemented Solution:** Updated `safeCompare()` to compare fixed 32-byte HMAC-SHA256 digests (`COMPARE_KEY = randomBytes(32)`) via `timingSafeEqual` + byte-length check, and bounded `slug` (`<= 128`) and `password` (`<= 256`) in `adminLoginSchema`.
- **Verification:** Verified in `tests/security.test.ts` (Suites 1 & 2).

#### L2. `parseOrderId` Accepting Out-of-Range 32-Bit Integers & Exponential/Whitespace Strings
- **Vulnerability:** `Number(rawId)` + `Number.isInteger(id) && id > 0` accepted `"2147483648"` (exceeding PostgreSQL `serial` int32 max `2147483647`), `"1e2"`, and `" 1 "`.
- **Impact:** Out-of-range IDs triggered a PostgreSQL integer-overflow `500` error instead of `400`.
- **Affected Files / Symbols:** `src/app/api/admin/orders/[id]/route.ts` (`parseOrderId`, `MAX_PG_INT32`)
- **Implemented Solution:** Restricted `parseOrderId()` to `/^\d+$/` and `1 <= id <= 2_147_483_647`.
- **Verification:** Verified in `tests/security.test.ts` (Suite 5: `0`, `-1`, `1.5`, `1e2`, `' 1 '`, `2147483648`, `'abc'` all return `400`).

#### L3. TOCTOU Race Window on `submissionsOpen` Lock Check in `POST /api/orders`
- **Vulnerability:** `POST /api/orders` queried `rosterSettings` in one `neon-http` request and inserted into `shirtOrders` in a second request.
- **Impact:** Concurrent public submissions could succeed immediately after an admin locked submissions.
- **Affected Files / Symbols:** `src/app/api/orders/route.ts` (`POST`)
- **Implemented Solution:** Replaced the two-step check-then-insert with a single atomic SQL `INSERT INTO shirt_orders ... SELECT ... WHERE COALESCE((SELECT submissions_open FROM roster_settings WHERE id = 1), true) = true RETURNING ...` statement (while retaining atomic DB `UNIQUE` enforcement on `shirt_number` -> `409`).
- **Verification:** Verified in `tests/security.test.ts` (Suite 4: `submissionsOpen=false` returns `403`, duplicate `23505` returns `409`).

#### L4. Public Serialization of Sequential Database `id`
- **Vulnerability:** `getPublicRosterState()`, `HomePage`, and `POST /api/orders` exposed internal sequential `shirt_orders.id` values publicly even though `PublicRosterClient` only used `id` as a React row key.
- **Impact:** Minor disclosure of total historical order count and deletion gaps.
- **Affected Files / Symbols:** `src/lib/orders.ts` (`PublicShirtOrder`, `AdminShirtOrder`, `getPublicRosterState`), `src/app/api/orders/route.ts`, `src/app/page.tsx`, `src/components/PublicRosterClient.tsx` (`OrderRecord`)
- **Implemented Solution:** Removed `id` from `PublicShirtOrder`, `getPublicRosterState()`, `HomePage`, `POST /api/orders`, and `OrderRecord` (keeping `id` on `AdminShirtOrder` / `AdminOrderRecord`), and keyed public roster rows by unique `order.shirtNumber`.
- **Verification:** Verified in `tests/security.test.ts` (Suite 4) and live `next start` `GET /api/orders` (`['name', 'shirtNumber', 'size', 'createdAt']`).

#### L5. Unhandled DB Errors in Admin Routes/SSR, Non-Strict Zod Schemas, and Duplicated Logout Cookie Flags
- **Vulnerability:** `GET /api/admin/orders`, `PATCH /api/admin/settings`, and `SecretAdminPage` lacked `try/catch` around DB calls; Zod schemas omitted `.strict()`; `logout/route.ts` duplicated cookie flags manually.
- **Impact:** Unhandled DB exceptions, silent ignoring of unknown fields, and risk of cookie-attribute drift on logout.
- **Affected Files / Symbols:** `src/app/api/admin/orders/route.ts`, `src/app/api/admin/settings/route.ts`, `src/app/[adminSlug]/page.tsx`, `src/lib/validation.ts`, `src/lib/admin-auth.ts` (`getAdminCookieClearOptions`), `src/app/api/admin/logout/route.ts`
- **Implemented Solution:** Added `try/catch` error handling across all admin routes and `SecretAdminPage` (`initialError`), added `.strict()` to all Zod schemas (`adminOrderUpdateSchema`, `adminPatchOrderSchema`, `adminSettingsSchema`, `adminLoginSchema`), and derived logout cookies from `getAdminCookieClearOptions()`.
- **Verification:** Verified in `tests/security.test.ts` (Suites 1, 2, 4, 5).

#### L6. Dev-Only `esbuild` Advisories (`GHSA-67mh-4wv8-2f99`), `.env.local` Over-Provisioning, and Config Hygiene
- **Vulnerability:** `npm audit` reported 4 moderate dev-only advisories via `drizzle-kit@0.31.11` -> `@esbuild-kit/*` -> `esbuild@0.18.20` (`GHSA-67mh-4wv8-2f99`); `.env.local` held 27 Vercel-pulled variables when the app uses 5; `.gitignore` omitted log/key patterns; `drizzle.config.ts` used a non-null assertion without a clear error.
- **Impact:** Dev-server exposure only if running `drizzle-kit studio` on untrusted networks; broader local credential surface in `.env.local`.
- **Affected Files / Symbols:** `.gitignore`, `drizzle.config.ts`, `next.config.ts` (`images: { unoptimized: true }`), `tsconfig.json`
- **Implemented Solution:** Added `*.log`, `npm-debug.log*`, `yarn-*.log*`, `pnpm-debug.log*`, `*.pem`, `*.key`, `coverage`, and `.eslintcache` to `.gitignore`; added an explicit missing-URL error guard in `drizzle.config.ts`; set `images: { unoptimized: true }` in `next.config.ts`. Evaluated `tsconfig.json` `noUncheckedIndexedAccess` (deferred to avoid breaking existing indexed lookups while keeping `strict: true`).
- **Verification:** `npm audit --omit=dev` passes cleanly (`0` production vulnerabilities); `npx tsc --noEmit` passes.

---

### Verified Clean Controls
- **SQL Injection:** All Drizzle queries use parameterized builders (`eq`, `asc`, `.values()`, `.set()`) or typed SQL `CAST(...)` parameters (`src/app/api/orders/route.ts`).
- **Authorization & Fail-Closed Auth:** All `/api/admin/orders*` and `/api/admin/settings` handlers enforce `isAdminAuthenticated()` prior to DB access; unconfigured or invalid secrets fail closed (`false`).
- **PII / Payment Isolation:** `paid` is never selected or returned by `getPublicRosterState()`, `HomePage`, or `/api/orders`, and unauthenticated visits to `/[adminSlug]` never query or serialize roster data.
- **DOM XSS & Open Redirects:** Zero occurrences of `dangerouslySetInnerHTML`, `innerHTML`, `eval`, inline `style=` attributes, or user-controlled redirects/URLs.

---

## 4. Residual Risks & Operational Recommendations

1. **Per-Instance In-Memory Rate Limiting (`src/lib/security.ts`):**  
   `checkRateLimit()` stores sliding-window timestamps in a bounded in-memory `Map` (`MAX_RATE_LIMIT_KEYS = 5000`). On serverless platforms such as Vercel, counters are per-warm-instance and reset on cold starts or across concurrent instances. For strict multi-instance enforcement, back `checkRateLimit()` with a shared store (e.g., Upstash Redis / Vercel KV) and consider adding Cloudflare Turnstile or an event passcode on `POST /api/orders` if public spam persists. Note also that `getClientIp()` prioritizes `x-vercel-forwarded-for`, `x-real-ip`, and `x-forwarded-for`, assuming deployment behind Vercel or a reverse proxy that strips/overwrites client-supplied forwarding headers.

2. **Per-Session Logout Revocation vs. Credential-Bound Cookies (`src/lib/admin-auth.ts`):**  
   Tokens (`admin.${exp}.${ver}.${sig}`) are bounded to an 8-hour TTL (`28800`s) and automatically invalidated whenever `ADMIN_PASSWORD`, `ADMIN_PATH`, or `AUTH_SECRET` is rotated. However, `POST /api/admin/logout` clears the browser cookie without maintaining a server-side revocation list; if an attacker steals a cookie prior to logout, instant server-side revocation requires rotating one of the environment secrets (or adding a DB-backed `admin_sessions` / `session_epoch` column in a future schema migration).

3. **Dev-Only `drizzle-kit` / `esbuild@0.18.20` Advisories (`GHSA-67mh-4wv8-2f99`):**  
   4 moderate dev-only advisories remain in `drizzle-kit@0.31.11` -> `@esbuild-kit/*` -> `esbuild@0.18.20` (`npm audit --omit=dev` has `0` vulnerabilities). Avoid running `drizzle-kit studio` on untrusted networks and upgrade to `drizzle-kit` 1.x once stable (do not run `npm audit fix --force`, which downgrades `drizzle-kit` to `0.18.1`).

4. **Secret-URL (`ADMIN_PATH`) Exposure Characteristics:**  
   Even with `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`, URL paths appear in browser history and server/CDN access logs. Continue treating `ADMIN_PATH` strictly as defense-in-depth alongside strong `ADMIN_PASSWORD` and `AUTH_SECRET` values.

5. **Local Environment Hygiene & TypeScript Strictness:**  
   Prune unused Vercel/AWS/Neon variables from local `.env.local` if not needed for local development, and consider enabling `noUncheckedIndexedAccess: true` in `tsconfig.json` after addressing existing indexed array accesses.
