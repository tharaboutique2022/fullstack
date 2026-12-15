import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

const root = resolve(__dirname, '..', '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8').replace(/\r\n/g, '\n');

describe('backend Dockerfile', () => {
  const file = read('backend/Dockerfile');

  it('is multi-stage, installs only production dependencies for the runtime, and runs as a non-root user', () => {
    expect(file.match(/^FROM /gm)?.length).toBeGreaterThanOrEqual(3);
    expect(file).toMatch(/npm ci --omit=dev/);
    expect(file).toMatch(/^USER node$/m);
    expect(file).toMatch(/AS runtime/);
  });

  it('never runs migrations on container start', () => {
    const startLines = file.split('\n').filter((l) => /^(CMD|ENTRYPOINT)/.test(l)).join('\n');
    expect(startLines).not.toMatch(/migrate/);
    expect(startLines).toMatch(/dist\/server\.js/);
  });

  it('does not bake secrets or env files into the image', () => {
    expect(file).not.toMatch(/COPY .*\.env/);
    expect(read('.dockerignore')).toMatch(/\*\*\/\.env$/m);
  });

  it('has a health check and forwards SIGTERM (tini) so graceful shutdown runs', () => {
    expect(file).toMatch(/HEALTHCHECK/);
    expect(file).toMatch(/tini/);
  });
});

describe('docker-compose.yml', () => {
  const compose = read('docker-compose.yml');

  it('persists Postgres data at the real data directory', () => {
    expect(compose).toContain('postgres_data:/var/lib/postgresql/data');
    expect(compose).not.toMatch(/postgres_data:\/data\b/);
  });

  it('has a database healthcheck, a backend that waits for it, and a separate migrate step', () => {
    expect(compose).toMatch(/pg_isready/);
    expect(compose).toMatch(/condition: service_healthy/);
    expect(compose).toMatch(/^ {2}migrate:/m);
    expect(compose).toMatch(/prisma", "migrate", "deploy/);
  });

  it('does not publish Postgres on every network interface', () => {
    expect(compose).toContain('127.0.0.1:5432:5432');
  });
});

describe('package engines', () => {
  it('requires Node 20+', () => {
    for (const p of ['package.json', 'backend/package.json']) {
      expect(JSON.parse(read(p)).engines.node).toBe('>=20');
    }
  });
});

describe('release docs', () => {
  it('exist', () => {
    expect(existsSync(resolve(root, 'docs/DEPLOYMENT.md'))).toBe(true);
  });
});
