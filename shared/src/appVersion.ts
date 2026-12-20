/** Compares dotted versions numerically ("1.10.0" is newer than "1.9.0"). Returns negative, 0 or positive. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map((part) => {
        const n = parseInt(part, 10);
        return Number.isFinite(n) ? n : 0;
      });
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export type AppPlatform = 'ios' | 'android';

export interface PlatformVersionConfig {
  minVersion: string;
  latestVersion: string;
  storeUrl: string;
}

export interface AppConfig {
  ios: PlatformVersionConfig;
  android: PlatformVersionConfig;
  maintenance: { enabled: boolean; message: string };
}

export interface VersionVerdict {
  /** Below the minimum: the app must show a blocking Update screen. */
  updateRequired: boolean;
  /** Below the latest (but not below the minimum): a dismissible banner. */
  updateAvailable: boolean;
}

export function evaluateAppVersion(current: string, config: Pick<PlatformVersionConfig, 'minVersion' | 'latestVersion'>): VersionVerdict {
  const updateRequired = compareVersions(current, config.minVersion) < 0;
  return { updateRequired, updateAvailable: !updateRequired && compareVersions(current, config.latestVersion) < 0 };
}
