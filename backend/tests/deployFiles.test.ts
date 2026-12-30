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

describe('mobile eas.json', () => {
  const eas = JSON.parse(read('mobile/eas.json')) as {
    build: Record<string, { env?: Record<string, string>; channel?: string }>;
  };

  it('has development, staging and production profiles', () => {
    expect(Object.keys(eas.build)).toEqual(expect.arrayContaining(['development', 'staging', 'production']));
  });

  it('staging and production use different API URLs, both https, and no update channels', () => {
    const staging = eas.build.staging.env!.EXPO_PUBLIC_API_BASE_URL;
    const production = eas.build.production.env!.EXPO_PUBLIC_API_BASE_URL;
    expect(staging).toMatch(/^https:\/\//);
    expect(production).toMatch(/^https:\/\//);
    expect(staging).not.toBe(production);
    // A channel makes eas build require expo-updates, which the app does not use.
    expect(eas.build.staging.channel).toBeUndefined();
    expect(eas.build.production.channel).toBeUndefined();
    expect(eas.build.staging.env!.EXPO_PUBLIC_APP_ENV).toBe('staging');
    expect(eas.build.production.env!.EXPO_PUBLIC_APP_ENV).toBe('production');
  });

  it('keeps no secrets in the bundle-visible env (EXPO_PUBLIC_* only, no key/secret/password names)', () => {
    for (const profile of Object.values(eas.build)) {
      for (const key of Object.keys(profile.env ?? {})) {
        // SENTRY_DISABLE_AUTO_UPLOAD is a build switch, not a value the app bundles.
        expect(key).toMatch(/^(EXPO_PUBLIC_|SENTRY_DISABLE_AUTO_UPLOAD$)/);
        expect(key).not.toMatch(/SECRET|PASSWORD|PRIVATE/i);
      }
    }
  });
});

describe('GitHub Actions', () => {
  const ci = read('.github/workflows/ci.yml');
  const deploy = read('.github/workflows/deploy.yml');

  it('CI runs Postgres, build, tests, type-checks, the audit and gitleaks', () => {
    expect(ci).toMatch(/image: postgres:16/);
    expect(ci).toMatch(/npm test/);
    expect(ci).toMatch(/npm run build/);
    expect(ci).toMatch(/tsc --noEmit/);
    expect(ci).toMatch(/npm audit --omit=dev --audit-level=high/);
    expect(ci).toMatch(/gitleaks\/gitleaks-action/);
    expect(ci).toMatch(/fetch-depth: 0/);
  });

  it('CI test database name satisfies the test-suite safety guard and differs from DATABASE_URL', () => {
    const test = /DATABASE_URL_TEST: .*\/(\w+)\s/.exec(ci)?.[1];
    const main = /DATABASE_URL: .*\/(\w+)\s/.exec(ci)?.[1];
    expect(test).toMatch(/test/i);
    expect(main).toBeTruthy();
    expect(main).not.toBe(test);
  });

  it('CI uses least-privilege permissions and no hard-coded real secrets', () => {
    expect(ci).toMatch(/permissions:\s+contents: read/);
    expect(ci).not.toMatch(/rzp_(live|test)_[A-Za-z0-9]{6,}/);
  });

  it('deploy: staging follows CI, production follows staging behind its own environment', () => {
    expect(deploy).toMatch(/uses: \.\/\.github\/workflows\/ci\.yml/);
    expect(deploy).toMatch(/staging:[\s\S]*needs: ci/);
    expect(deploy).toMatch(/production:[\s\S]*needs: staging/);
    expect(deploy).toMatch(/name: production/);
    expect(deploy).toMatch(/branches: \[main\]/);
    expect(deploy).toMatch(/cancel-in-progress: false/);
  });

  it('deploy reads hooks from secrets and checks /ready afterwards', () => {
    expect(deploy).toMatch(/secrets\.RENDER_DEPLOY_HOOK/);
    expect(deploy).toMatch(/\/ready/);
    expect(deploy).not.toMatch(/hooks\.render\.com/);
  });

  it('dependabot covers npm, docker and actions', () => {
    const dep = read('.github/dependabot.yml');
    for (const eco of ['npm', 'docker', 'github-actions']) expect(dep).toContain(`package-ecosystem: ${eco}`);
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
    expect(existsSync(resolve(root, 'docs/RUNBOOK.md'))).toBe(true);
  });

  it('runbook covers rollback, restore, every secret rotation, payment failures and uptime', () => {
    const runbook = read('docs/RUNBOOK.md');
    for (const heading of [/Roll back a deploy/, /Restore the database/, /JWT secret/, /Razorpay API keys/, /webhook secret/i, /Payments are failing/, /Uptime monitoring/, /Contacts/, /Drills/]) {
      expect(runbook).toMatch(heading);
    }
    expect(runbook).toContain('/ready');
  });

  it('runbook and deployment docs contain no real-looking secrets', () => {
    for (const file of ['docs/RUNBOOK.md', 'docs/DEPLOYMENT.md']) {
      const text = read(file);
      expect(text).not.toMatch(/rzp_(live|test)_[A-Za-z0-9]{8,}/);
      expect(text).not.toMatch(/postgres(ql)?:\/\/[^\s<:]+:[^\s<@]+@(?!HOST)/);
    }
  });
});
