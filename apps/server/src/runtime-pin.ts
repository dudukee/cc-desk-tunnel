import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type RuntimePin = { cli: string; sdk: string };
const version = /^\d+\.\d+\.\d+$/;

export function pinFile(dataDir: string) {
  return join(dirname(dataDir), 'config', 'runtime.json');
}

export function pairFromCli(cli: string): RuntimePin | undefined {
  const patch = /^2\.1\.(\d+)$/.exec(cli)?.[1];
  return patch ? { cli, sdk: `0.3.${patch}` } : undefined;
}

export function assertPair(pin: RuntimePin) {
  if (!version.test(pin.cli) || !version.test(pin.sdk)) throw new Error('cli 和 sdk 须是 X.Y.Z。');
  if (pin.cli.split('.').at(-1) !== pin.sdk.split('.').at(-1))
    throw new Error(`CLI ${pin.cli} 与 SDK ${pin.sdk} 补丁号不一致。`);
}

export function readPin(dataDir: string): RuntimePin | undefined {
  const path = pinFile(dataDir);
  if (!existsSync(path)) return;
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!value || typeof value !== 'object') throw new Error('runtime.json 无效。');
  const { cli, sdk } = value as Record<string, unknown>;
  if (typeof cli !== 'string' || typeof sdk !== 'string')
    throw new Error('runtime.json 需要 cli 和 sdk。');
  const pin = { cli, sdk };
  assertPair(pin);
  return pin;
}

type Run = (
  command: string,
  args: string[],
  options: { encoding: 'utf8'; cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number },
) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr'>;

function installedCli(prefix: string, run: Run) {
  const bin = join(prefix, 'bin', 'claude');
  if (!existsSync(bin)) return '';
  return (run(bin, ['--version'], { encoding: 'utf8' }).stdout ?? '').trim().split(/\s+/)[0] ?? '';
}

function installedSdk(root: string) {
  try {
    return JSON.parse(
      readFileSync(join(root, 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8'),
    ).version as string;
  } catch {
    return '';
  }
}

function npm(args: string[], cwd: string, env: NodeJS.ProcessEnv, run: Run) {
  const result = run('npm', args, { cwd, env, encoding: 'utf8', timeout: 900_000 });
  if (result.status !== 0)
    throw new Error(result.stderr.trim().split('\n').at(-1) || 'npm install 失败。');
}

// Installs the pinned CLI / SDK when they differ. Call before importing the Agent SDK.
export function applyRuntimePin(
  options: { dataDir: string; claude?: { executable?: string } },
  env: NodeJS.ProcessEnv = process.env,
  programRoot: string,
  run: Run = spawnSync,
) {
  const pin = readPin(options.dataDir);
  if (!pin) return;
  if (!env.CLAUDE_PATH) {
    const prefix = join(dirname(options.dataDir), 'cli');
    if (installedCli(prefix, run) !== pin.cli) {
      console.log(`安装 Claude Code ${pin.cli} …`);
      mkdirSync(prefix, { recursive: true });
      npm(
        ['install', '--global', '--prefix', prefix, `@anthropic-ai/claude-code@${pin.cli}`],
        prefix,
        env,
        run,
      );
    }
    const bin = join(prefix, 'bin', 'claude');
    if (options.claude && existsSync(bin)) options.claude.executable = bin;
  }
  if (installedSdk(programRoot) === pin.sdk) return;
  try {
    accessSync(join(programRoot, 'node_modules'), constants.W_OK);
  } catch {
    throw new Error('程序目录不可写，无法安装 Agent SDK（需要数据目录里的 overlay）。');
  }
  console.log(`安装 Agent SDK ${pin.sdk} …`);
  npm(
    [
      'install',
      '--omit=dev',
      '--workspace=@cc-desk-tunnel/server',
      `@anthropic-ai/claude-agent-sdk@${pin.sdk}`,
    ],
    programRoot,
    env,
    run,
  );
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invoked) {
  const dataDir = process.env.PROXY_DATA_DIR;
  if (!dataDir) throw new Error('PROXY_DATA_DIR missing');
  applyRuntimePin(
    { dataDir, claude: { executable: 'claude' } },
    process.env,
    fileURLToPath(new URL('../../../', import.meta.url)),
  );
}
