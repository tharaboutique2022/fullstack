import fs from 'fs';
import path from 'path';

/**
 * Builds the list of every HTTP route straight from the Express app, together with the guards that apply to it.
 *
 * Express 5 does not keep the path a router was mounted at, so mount paths are recovered by testing each mount
 * layer against the string literals used in `app.use('<path>', ...)` inside src/app.ts. A mount whose path is not a
 * literal there fails loudly (see `unresolvedMounts`), so nothing can be silently skipped.
 */
export interface RouteInfo {
  method: string;
  path: string;
  /** an `authenticate` middleware runs before the handler */
  authenticated: boolean;
  /** roles required via `authorize(...)`, if any */
  roles: string[] | null;
}

type Layer = {
  name: string;
  slash?: boolean;
  matchers: Array<(input: string) => false | { path: string }>;
  handle: { stack?: Layer[]; roles?: string[] };
  route?: { path: string; methods: Record<string, boolean>; stack: Layer[] };
};

const appSource = fs.readFileSync(path.resolve(__dirname, '../../src/app.ts'), 'utf8');
const literalMounts = [...appSource.matchAll(/app\.use\(\s*'(\/[^']*)'/g)].map((m) => m[1]);

export const unresolvedMounts: string[] = [];

function mountPrefix(layer: Layer): string | null {
  if (layer.slash) return ''; // app.use(fn) with no path: applies everywhere
  const hits = literalMounts.filter((candidate) => {
    const match = layer.matchers[0](candidate);
    return match !== false && match.path === candidate;
  });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return hits.sort((a, b) => b.length - a.length)[0];
  return null;
}

interface Guards {
  authenticated: boolean;
  roles: string[] | null;
}

function applyGuard(guards: Guards, layer: Layer): Guards {
  if (layer.name === 'authenticate') return { ...guards, authenticated: true };
  if (layer.name === 'authorize') return { authenticated: guards.authenticated, roles: layer.handle.roles ?? [] };
  return guards;
}

function walk(stack: Layer[], prefix: string, inherited: Guards, sink: RouteInfo[], appLevel: boolean): void {
  // Guards declared at app level apply to later routes under their own path prefix only.
  const appGuards: Array<{ prefix: string; layer: Layer }> = [];
  let local = inherited;

  for (const layer of stack) {
    if (layer.route) {
      let guards = local;
      for (const g of appGuards) {
        if (`${prefix}${layer.route.path}`.startsWith(g.prefix)) guards = applyGuard(guards, g.layer);
      }
      for (const handler of layer.route.stack) guards = applyGuard(guards, handler);
      for (const method of Object.keys(layer.route.methods)) {
        sink.push({
          method: method.toUpperCase(),
          path: `${prefix}${layer.route.path}`.replace(/\/+$/, '') || '/',
          authenticated: guards.authenticated,
          roles: guards.roles,
        });
      }
      continue;
    }

    if (layer.handle.stack) {
      const sub = appLevel ? mountPrefix(layer) : '';
      if (sub === null) {
        unresolvedMounts.push(`router layer #${stack.indexOf(layer)}`);
        continue;
      }
      let guards = local;
      for (const g of appGuards) if (`${prefix}${sub}`.startsWith(g.prefix)) guards = applyGuard(guards, g.layer);
      walk(layer.handle.stack, `${prefix}${sub}`, guards, sink, false);
      continue;
    }

    // plain middleware
    if (appLevel) {
      const p = mountPrefix(layer);
      if (p !== null && (layer.name === 'authenticate' || layer.name === 'authorize')) {
        appGuards.push({ prefix: p, layer });
      }
    } else {
      local = applyGuard(local, layer);
    }
  }
}

export function listRoutes(app: unknown): RouteInfo[] {
  unresolvedMounts.length = 0;
  const router = (app as { router: { stack: Layer[] } }).router;
  const sink: RouteInfo[] = [];
  walk(router.stack, '', { authenticated: false, roles: null }, sink, true);
  return sink;
}
