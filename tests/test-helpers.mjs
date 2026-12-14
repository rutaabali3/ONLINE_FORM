export const TEST_ENV = {
  ADMIN_PATH: 'test-admin-slug-9876543210',
  ADMIN_PASSWORD: 'test-password-strong-1234',
  AUTH_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
  NODE_ENV: 'test',
};

export function applyTestEnv(overrides = {}) {
  const merged = { ...TEST_ENV, ...overrides };
  for (const [k, v] of Object.entries(merged)) {
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
}

export function resetTestGlobals(db) {
  globalThis.__TEST_COOKIES__ = new Map();
  globalThis.__TEST_REQUEST_HEADERS__ = new Map();
  globalThis.__TEST_METRICS__ = [];
  globalThis.__TEST_DB__ = db;
}

export function makeJsonRequest(url, method, body, headers = {}) {
  const reqHeaders = new Headers({
    host: 'localhost:3000',
    origin: 'http://localhost:3000',
    'sec-fetch-site': 'same-origin',
    'content-type': 'application/json',
    ...headers,
  });

  const init = { method, headers: reqHeaders };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request(url, init);
}

export function parseSetCookieValue(setCookieHeader, cookieName) {
  if (!setCookieHeader) return null;
  const prefix = `${cookieName}=`;
  const parts = setCookieHeader.split(';');
  const first = parts[0]?.trim() ?? '';
  if (!first.startsWith(prefix)) return null;
  return first.slice(prefix.length);
}
