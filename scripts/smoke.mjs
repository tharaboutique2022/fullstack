#!/usr/bin/env node
/**
 * Smoke test for a running API. Read-only except one login attempt.
 *
 *   node scripts/smoke.mjs https://api.example.com
 *   SMOKE_EMAIL=you@example.com SMOKE_PASSWORD=... node scripts/smoke.mjs https://api.example.com
 *
 * Without SMOKE_EMAIL/SMOKE_PASSWORD the login check only proves the route answers (a wrong password must be 401).
 * Credentials are read from the environment and never printed. Exit code 1 when any check fails.
 * Node 20+ (global fetch).
 */
const base = (process.argv[2] ?? process.env.SMOKE_BASE_URL ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(base)) {
  console.error('Usage: node scripts/smoke.mjs <base-url>   e.g. http://localhost:4000');
  process.exit(2);
}

const results = [];
async function check(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - started, detail });
  } catch (error) {
    results.push({ name, ok: false, ms: Date.now() - started, detail: error instanceof Error ? error.message : String(error) });
  }
}

async function call(path, init = {}) {
  const res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(15000), redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON (HTML pages)
  }
  return { res, text, json };
}
const expect = (cond, message) => {
  if (!cond) throw new Error(message);
};

await check('GET /health', async () => {
  const { res, json } = await call('/health');
  expect(res.status === 200 && json?.success === true, `status ${res.status}`);
});

await check('GET /ready (database reachable)', async () => {
  const { res } = await call('/ready');
  expect(res.status === 200, `status ${res.status}`);
});

await check('GET /api/products (catalogue answers)', async () => {
  const { res, json } = await call('/api/products?limit=1');
  expect(res.status === 200 && json?.success === true, `status ${res.status}`);
  return 'ok';
});

await check('GET /api/app-config', async () => {
  const { res, json } = await call('/api/app-config');
  expect(res.status === 200 && json?.data?.maintenance !== undefined, `status ${res.status}`);
  expect(json.data.maintenance.enabled === false, 'maintenance mode is ON');
});

await check('GET /api/settings/public (support info and fees)', async () => {
  const { res, json } = await call('/api/settings/public');
  expect(res.status === 200 && typeof json?.data?.supportEmail === 'string', `status ${res.status}`);
});

await check('GET /legal/privacy (public policy page)', async () => {
  const { res, text } = await call('/legal/privacy');
  expect(res.status === 200 && text.includes('<h1>'), `status ${res.status}`);
  if (text.includes('Draft, review before launch')) return 'WARNING: still the draft text';
});

await check('GET /delete-account (public page)', async () => {
  const { res } = await call('/delete-account');
  expect(res.status === 200, `status ${res.status}`);
});

await check('POST /api/auth/login', async () => {
  const email = process.env.SMOKE_EMAIL;
  const password = process.env.SMOKE_PASSWORD;
  const body = JSON.stringify(email && password ? { email, password } : { email: 'smoke-test@example.invalid', password: 'not-a-real-password' });
  const { res, json } = await call('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  if (email && password) {
    expect(res.status === 200 && typeof json?.data?.token === 'string', `real login failed with status ${res.status}`);
    return 'signed in (token not shown)';
  }
  expect(res.status === 401, `expected 401 for a bad login, got ${res.status}`);
  return 'route answers (no SMOKE_EMAIL given)';
});

console.log(`Smoke test against ${base}\n`);
let failed = 0;
for (const r of results) {
  if (!r.ok) failed += 1;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.ms} ms)${r.detail ? ` - ${r.detail}` : ''}`);
}
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
