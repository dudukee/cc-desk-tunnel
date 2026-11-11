import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import type { ServerOptions } from './server.ts';

export function cliPrefix(dataDir: string) {
  return join(dirname(dataDir), 'cli');
}

// The image's CLI is root-owned, so `claude update` cannot write it. Copy once into the data volume
// and run that copy: manual upgrades through `manage.sh claude` persist across container recreation.
export function ensureWritableClaude(options: ServerOptions, env: NodeJS.ProcessEnv = process.env) {
  if (!options.claude) return;
  if (env.CLAUDE_PATH) return;
  const runtimeDir = env.PROXY_RUNTIME_DIR;
  if (!runtimeDir) return;
  const dest = cliPrefix(options.dataDir);
  const destBin = join(dest, 'bin', 'claude');
  const src = join(runtimeDir, 'cli');
  if (!existsSync(destBin) && existsSync(join(src, 'bin', 'claude'))) {
    mkdirSync(dirname(dest), { recursive: true });
    rmSync(dest, { recursive: true, force: true });
    cpSync(src, dest, { recursive: true });
  }
  if (!existsSync(destBin)) return;
  options.claude.executable = destBin;
  const bin = join(dest, 'bin');
  const path = env.PATH ?? '';
  if (!path.split(delimiter).includes(bin)) env.PATH = path ? `${bin}${delimiter}${path}` : bin;
}
