import { readFileSync } from 'node:fs';
import type { ServiceUpdate } from '@cc-desk-tunnel/protocol';

const versionPattern = /^\d+\.\d+\.\d+$/;
export type UpdateOptions = {
  repository: string;
  token?: string;
  api?: string;
};

export function serviceVersion(): string {
  return JSON.parse(readFileSync(new URL('../../desktop/package.json', import.meta.url), 'utf8'))
    .version;
}
export function isNewer(candidate: string, current: string) {
  const [a, b] = [candidate, current].map((version) => version.split('.').map(Number));
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return false;
}

// 只读取正式发布的版本号并提示宿主升级，不下载程序、安装包或依赖。
export class ServiceUpdates {
  state: ServiceUpdate = { state: 'idle' };
  readonly version = serviceVersion();
  private options: UpdateOptions;
  private notify: (state: ServiceUpdate) => void;
  private pending: Promise<void> | undefined;
  private first: NodeJS.Timeout | undefined;
  private timer: NodeJS.Timeout | undefined;
  constructor(options: UpdateOptions, notify: (state: ServiceUpdate) => void) {
    this.options = options;
    this.notify = notify;
  }
  start() {
    this.first = setTimeout(() => void this.check(), 60_000);
    this.first.unref();
    this.timer = setInterval(() => void this.check(), 6 * 3600_000);
    this.timer.unref();
  }
  stop() {
    clearTimeout(this.first);
    clearInterval(this.timer);
  }
  private set(state: ServiceUpdate) {
    this.state = state;
    this.notify(state);
  }
  check() {
    this.pending ??= (async () => {
      this.set({ ...this.state, state: 'checking', detail: undefined });
      try {
        const response = await fetch(
          `${this.options.api ?? 'https://api.github.com'}/repos/${this.options.repository}/releases/latest`,
          {
            headers: {
              Accept: 'application/vnd.github+json',
              ...(this.options.token ? { Authorization: `Bearer ${this.options.token}` } : {}),
            },
            signal: AbortSignal.timeout(60_000),
          },
        );
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error(`发布页无法访问（${response.status}），请检查仓库和只读令牌。`);
        }
        const release = (await response.json()) as { tag_name?: unknown };
        const latest =
          typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/, '') : '';
        if (!versionPattern.test(latest)) throw new Error('发布标签不是版本号 X.Y.Z。');
        this.set(
          isNewer(latest, this.version)
            ? { state: 'manual', latest, checkedAt: Date.now() }
            : { state: 'idle', checkedAt: Date.now() },
        );
      } catch (error) {
        this.set({ state: 'failed', detail: (error as Error).message, checkedAt: Date.now() });
      }
    })().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
}
