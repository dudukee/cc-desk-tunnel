import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ServerOptions } from './server.ts';

export type RuntimePin = { cli: string; sdk: string };
const version = /^\d+\.\d+\.\d+$/;
const sdkPackage = '@anthropic-ai/claude-agent-sdk';

export function pinFile(dataDir: string) {
  return join(dirname(dataDir), 'config', 'runtime.json');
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
  options: { encoding: 'utf8'; cwd?: string; timeout: number },
) => Pick<SpawnSyncReturns<string>, 'status' | 'stdout' | 'stderr' | 'error'>;

function pairDir(dataDir: string, pin: RuntimePin) {
  return join(dirname(dataDir), 'runtime', `${pin.cli}-${pin.sdk}`);
}

function cliBin(root: string) {
  return join(root, 'node_modules', '.bin', 'claude');
}

async function loadPair(root: string, pin: RuntimePin, run: Run) {
  const bin = cliBin(root);
  const sdk = join(root, 'node_modules', sdkPackage, 'package.json');
  if (!existsSync(bin) || !existsSync(sdk)) throw new Error('CLI 或 Agent SDK 未安装完整。');
  const cli = run(bin, ['--version'], { encoding: 'utf8', timeout: 10_000 });
  if (cli.status !== 0 || cli.stdout.trim().split(/\s+/)[0] !== pin.cli)
    throw new Error(`Claude Code 版本不是 ${pin.cli}。`);
  if (JSON.parse(readFileSync(sdk, 'utf8')).version !== pin.sdk)
    throw new Error(`Agent SDK 版本不是 ${pin.sdk}。`);

  // Resolve the SDK as an ESM import from the installed pair. The program and its other imports stay in place.
  const parentURL = pathToFileURL(join(root, 'package.json')).href;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      return nextResolve(specifier, specifier === sdkPackage ? { ...context, parentURL } : context);
    },
  });
  try {
    const sdk = await import(sdkPackage);
    for (const name of [
      'query',
      'deleteSession',
      'forkSession',
      'getSessionInfo',
      'getSessionMessages',
      'renameSession',
    ] as const)
      if (typeof sdk[name] !== 'function') throw new Error(`Agent SDK 缺少 ${name}。`);
    return hooks;
  } catch (error) {
    hooks.deregister();
    throw error;
  }
}

export async function prepareRuntimePair(dataDir: string, pin: RuntimePin, run: Run = spawnSync) {
  assertPair(pin);
  const target = pairDir(dataDir, pin);
  if (existsSync(target)) {
    (await loadPair(target, pin, run)).deregister();
    return;
  }
  mkdirSync(dirname(target), { recursive: true });
  const stage = mkdtempSync(join(dirname(target), '.install-'));
  try {
    console.log(`安装 Claude Code ${pin.cli} 和 Agent SDK ${pin.sdk} …`);
    const result = run(
      'npm',
      [
        'install',
        '--prefix',
        stage,
        '--no-audit',
        '--no-fund',
        '--omit=dev',
        `@anthropic-ai/claude-code@${pin.cli}`,
        `${sdkPackage}@${pin.sdk}`,
      ],
      { cwd: stage, encoding: 'utf8', timeout: 900_000 },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(result.stderr?.trim().split('\n').at(-1) || 'npm install 失败。');
    (await loadPair(stage, pin, run)).deregister();
    // Publish only a complete pair. A failed installation leaves both the active pair and its pin untouched.
    renameSync(stage, target);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// Run before importing the server. Startup never installs packages or activates half a pair.
export async function applyRuntimePin(
  { dataDir, claude }: Pick<ServerOptions, 'dataDir' | 'claude'>,
  env: NodeJS.ProcessEnv = process.env,
  run: Run = spawnSync,
) {
  if (!claude) return;
  try {
    const pin = readPin(dataDir);
    if (!pin) return;
    if (env.CLAUDE_PATH) throw new Error('CLAUDE_PATH 已指定外部 CLI。');
    const root = pairDir(dataDir, pin);
    await loadPair(root, pin, run);
    claude.executable = cliBin(root);
    claude.environment = { ...claude.environment, DISABLE_UPDATES: '1' };
    console.log(`使用 Claude Code ${pin.cli} 和 Agent SDK ${pin.sdk}。`);
  } catch (error) {
    console.warn(`未启用 runtime pin，使用默认运行时：${(error as Error).message}`);
  }
}
