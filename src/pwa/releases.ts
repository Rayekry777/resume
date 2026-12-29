import { version } from '../../package.json';

export const currentVersion = version;
export const releaseApi = 'https://api.github.com/repos/Rayekry777/resume/releases/latest';
export const releasesUrl = 'https://github.com/Rayekry777/resume/releases';
export const checkInterval = 6 * 60 * 60 * 1000;
export const preferences = {
  auto: 'resume:updates:auto',
  ignored: 'resume:updates:ignored',
  cache: 'resume:updates:latest',
};

export type Release = { version: string; notes: string; hasPackage: boolean; checkedAt: number };

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value);
}

export function isNewer(latest: string, installed = currentVersion) {
  if (!isVersion(latest) || !isVersion(installed)) return false;
  const local = installed.split('.').map(Number);
  for (const [index, part] of latest.split('.').entries()) {
    if (Number(part) !== local[index]) return Number(part) > local[index];
  }
  return false;
}

export function packageUrl(release: Release) {
  if (!release.hasPackage || !isVersion(release.version)) return undefined;
  return `${releasesUrl}/download/v${release.version}/resume-${release.version}.zip`;
}

export function parseRelease(input: unknown): Release {
  const data = input as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown; body?: unknown } | null;
  const tag = data?.tag_name;
  if (!data || data.draft !== false || data.prerelease !== false || typeof tag !== 'string' ||
      !tag.startsWith('v') || !isVersion(tag.slice(1)) || !Array.isArray(data.assets)) {
    throw new Error('无法识别最新正式版本，请前往 GitHub 查看。');
  }
  const version = tag.slice(1);
  // The only allowed download is the versioned static package in this repository.
  const hasPackage = data.assets.some(asset => asset?.name === `resume-${version}.zip` &&
    asset.state === 'uploaded' && asset.size > 0);
  return {
    version, hasPackage, checkedAt: Date.now(),
    notes: typeof data.body === 'string' ? data.body.slice(0, 16000) : '',
  };
}

export async function fetchRelease(signal: AbortSignal) {
  const response = await fetch(releaseApi, {
    method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store', signal,
  });
  if (response.status === 403 || response.status === 429) throw new Error('GitHub 暂时限制了检查次数，请稍后重试。');
  if (!response.ok) throw new Error('暂时无法检查更新，请稍后重试。');
  return parseRelease(await response.json());
}

export function readSetting(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeSetting(key: string, value: string) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export function cachedRelease(): Release | null {
  try {
    const entry = JSON.parse(readSetting(preferences.cache) ?? 'null');
    if (isVersion(entry?.version) && typeof entry.notes === 'string' && entry.notes.length <= 16000 &&
        typeof entry.hasPackage === 'boolean' && Number.isSafeInteger(entry.checkedAt) &&
        entry.checkedAt > 0 && entry.checkedAt <= Date.now()) return entry;
  } catch { /* A damaged cache must not prevent opening the editor. */ }
  return null;
}
