import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const SRC_ROOT = path.join(PROJECT_ROOT, 'src');

function resolveTsFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
    path.join(basePath, 'index.js'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) {
        return pathToFileURL(candidate).href;
      }
    } catch {
      // continue checking candidates
    }
  }
  return null;
}

const VIRTUAL_MODULES = {
  'test-mock://next/headers': `
    function getCookieMap() {
      if (!globalThis.__TEST_COOKIES__) {
        globalThis.__TEST_COOKIES__ = new Map();
      }
      return globalThis.__TEST_COOKIES__;
    }
    function getHeadersMap() {
      if (!globalThis.__TEST_REQUEST_HEADERS__) {
        globalThis.__TEST_REQUEST_HEADERS__ = new Map();
      }
      return globalThis.__TEST_REQUEST_HEADERS__;
    }
    export async function cookies() {
      const store = getCookieMap();
      return {
        get(name) {
          if (!store.has(name)) return undefined;
          return { name, value: store.get(name) };
        },
        has(name) {
          return store.has(name);
        },
        set(name, value) {
          if (typeof name === 'object' && name !== null) {
            store.set(name.name, name.value ?? '');
          } else {
            store.set(name, value ?? '');
          }
        },
        delete(name) {
          store.delete(name);
        },
        getAll() {
          return Array.from(store.entries()).map(([name, value]) => ({ name, value }));
        },
      };
    }
    export async function headers() {
      const h = getHeadersMap();
      return new Headers(Array.from(h.entries()));
    }
  `,
  'test-mock://vercel/functions': `
    export function metric(name, value, tags) {
      if (!globalThis.__TEST_METRICS__) {
        globalThis.__TEST_METRICS__ = [];
      }
      globalThis.__TEST_METRICS__.push({ name, value, tags });
    }
  `,
  'test-mock://db': `
    export function getDb() {
      if (!globalThis.__TEST_DB__) {
        throw new Error('Mock DB not configured in globalThis.__TEST_DB__');
      }
      return globalThis.__TEST_DB__;
    }
  `,
  'test-mock://next/navigation': `
    export function notFound() {
      const err = new Error('NEXT_NOT_FOUND');
      err.digest = 'NEXT_HTTP_ERROR_FALLBACK;404';
      throw err;
    }
    export function redirect(url) {
      const err = new Error('NEXT_REDIRECT:' + url);
      err.digest = 'NEXT_REDIRECT;replace;' + url + ';307;';
      throw err;
    }
    export function useRouter() {
      return {
        push() {},
        replace() {},
        refresh() {},
      };
    }
  `,
  'test-mock://next/link': `
    export default function Link() {
      return null;
    }
  `,
  'test-mock://server-only': `export {};`,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'next/headers') {
      return { url: 'test-mock://next/headers', shortCircuit: true };
    }
    if (specifier === 'next/navigation') {
      return { url: 'test-mock://next/navigation', shortCircuit: true };
    }
    if (specifier === 'next/link') {
      return { url: 'test-mock://next/link', shortCircuit: true };
    }
    if (specifier === 'server-only') {
      return { url: 'test-mock://server-only', shortCircuit: true };
    }
    if (specifier === '@vercel/functions') {
      return { url: 'test-mock://vercel/functions', shortCircuit: true };
    }
    if (specifier === '@/db' || specifier === '@/db/index') {
      return { url: 'test-mock://db', shortCircuit: true };
    }
    if (specifier === 'next/server') {
      return nextResolve('next/server.js', context);
    }

    if (specifier.startsWith('@/')) {
      const target = path.join(SRC_ROOT, specifier.slice(2));
      const resolvedUrl = resolveTsFile(target);
      if (resolvedUrl) {
        return { url: resolvedUrl, shortCircuit: true };
      }
    }

    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file://')
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = path.resolve(parentDir, specifier);
      const resolvedUrl = resolveTsFile(target);
      if (resolvedUrl) {
        return { url: resolvedUrl, shortCircuit: true };
      }
    }

    return nextResolve(specifier, context);
  },

  load(url, context, nextLoad) {
    if (url in VIRTUAL_MODULES) {
      return {
        format: 'module',
        source: VIRTUAL_MODULES[url],
        shortCircuit: true,
      };
    }

    if (url.startsWith('file://') && url.endsWith('.tsx')) {
      const filePath = fileURLToPath(url);
      const sourceText = fs.readFileSync(filePath, 'utf8');
      const transpiled = ts.transpileModule(sourceText, {
        fileName: filePath,
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      });
      return {
        format: 'module',
        source: transpiled.outputText,
        shortCircuit: true,
      };
    }

    return nextLoad(url, context);
  },
});
