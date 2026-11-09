import assert from 'node:assert/strict';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { applyRuntimePin, assertPair, pinFile, prepareRuntimePair } from '../src/runtime-pin.ts';

const pin = { cli: '2.1.319', sdk: '0.3.319' };
const installed = (stdout = '') => ({ status: 0, stdout, stderr: '' });

test('a runtime pin must pair versions with the same patch', () => {
  assertPair(pin);
  assert.throws(() => assertPair({ ...pin, sdk: '0.3.286' }), /补丁号/);
});

test('a failed install leaves the previous pin and removes its staging directory', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-pin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, 'state');
  const config = pinFile(dataDir);
  mkdirSync(dirname(config), { recursive: true });
  const previous = JSON.stringify({ cli: '2.1.293', sdk: '0.3.293' });
  writeFileSync(config, previous);

  await assert.rejects(
    prepareRuntimePair(dataDir, pin, () => ({
      status: 1,
      stdout: '',
      stderr: 'package unavailable',
    })),
    /package unavailable/,
  );
  assert.equal(readFileSync(config, 'utf8'), previous);
  assert.deepEqual(readdirSync(join(root, 'runtime')), []);
});

test('a stale pin falls back without trying to install packages on startup', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-pin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const options = { dataDir: join(root, 'state'), claude: { executable: 'claude' } };
  mkdirSync(dirname(pinFile(options.dataDir)), { recursive: true });
  writeFileSync(pinFile(options.dataDir), JSON.stringify(pin));
  const run = t.mock.fn(() => installed());
  const warn = t.mock.method(console, 'warn', () => {});

  await applyRuntimePin(options, {}, run);
  assert.equal(options.claude.executable, 'claude');
  assert.equal(run.mock.callCount(), 0);
  assert.equal(warn.mock.callCount(), 1);
});

test('a pinned CLI and SDK load from the data volume with a read-only program', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-pin-'));
  const program = join(root, 'app');
  t.after(() => {
    chmodSync(program, 0o755);
    rmSync(root, { recursive: true, force: true });
  });
  const entry = join(program, 'consumer.mjs');
  const sdkPackage = '@anthropic-ai/claude-agent-sdk';
  mkdirSync(program);
  writeFileSync(entry, `export { query } from '${sdkPackage}';\n`);
  chmodSync(program, 0o555);
  const options = { dataDir: join(root, 'data', 'state'), claude: { executable: 'claude' } };

  await prepareRuntimePair(options.dataDir, pin, (command, args, { cwd }) => {
    if (command !== 'npm') return installed(pin.cli);
    assert.ok(cwd?.startsWith(join(root, 'data', 'runtime')));
    assert.ok(args.includes(`@anthropic-ai/claude-code@${pin.cli}`));
    assert.ok(args.includes(`${sdkPackage}@${pin.sdk}`));
    const cli = join(cwd!, 'node_modules', '.bin', 'claude');
    const sdk = join(cwd!, 'node_modules', sdkPackage);
    mkdirSync(dirname(cli), { recursive: true });
    mkdirSync(sdk, { recursive: true });
    writeFileSync(cli, '');
    writeFileSync(
      join(sdk, 'package.json'),
      JSON.stringify({ version: pin.sdk, exports: './sdk.mjs' }),
    );
    writeFileSync(
      join(sdk, 'sdk.mjs'),
      `
      export const query = () => '${pin.sdk}';
      export const deleteSession = query, forkSession = query, getSessionInfo = query,
        getSessionMessages = query, renameSession = query;
    `,
    );
    return installed();
  });
  const config = pinFile(options.dataDir);
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, JSON.stringify(pin));

  await applyRuntimePin(options, {}, (command) => {
    assert.equal(
      command,
      join(root, 'data', 'runtime', '2.1.319-0.3.319', 'node_modules', '.bin', 'claude'),
    );
    return installed(pin.cli);
  });
  assert.equal(
    options.claude.executable,
    join(root, 'data', 'runtime', '2.1.319-0.3.319', 'node_modules', '.bin', 'claude'),
  );
  const consumer = await import(pathToFileURL(entry).href);
  assert.equal(consumer.query(), pin.sdk);
});
