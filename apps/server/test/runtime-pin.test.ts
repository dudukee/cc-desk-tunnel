import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyRuntimePin, assertPair, pairFromCli, pinFile, readPin } from '../src/runtime-pin.ts';

test('a 2.1 CLI version pairs with the same-patch Agent SDK', () => {
  assert.deepEqual(pairFromCli('2.1.319'), { cli: '2.1.319', sdk: '0.3.319' });
  assert.equal(pairFromCli('2.0.1'), undefined);
  assertPair({ cli: '2.1.319', sdk: '0.3.319' });
  assert.throws(() => assertPair({ cli: '2.1.319', sdk: '0.3.286' }), /补丁号/);
});

test('applyRuntimePin installs only what differs, and skips CLAUDE_PATH', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-pin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dataDir = join(root, 'state');
  const program = join(root, 'program');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(join(root, 'config'), { recursive: true });
  mkdirSync(join(root, 'cli', 'bin'), { recursive: true });
  writeFileSync(join(root, 'cli', 'bin', 'claude'), '#!/bin/sh\n');
  chmodSync(join(root, 'cli', 'bin', 'claude'), 0o755);
  mkdirSync(join(program, 'node_modules/@anthropic-ai/claude-agent-sdk'), { recursive: true });
  writeFileSync(
    join(program, 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'),
    '{"version":"0.3.286"}\n',
  );
  writeFileSync(pinFile(dataDir), '{"cli":"2.1.319","sdk":"0.3.319"}\n');
  const calls: string[][] = [];
  const run = (command: string, args: string[]) => {
    calls.push([command, ...args]);
    return { status: 0, stdout: command.endsWith('claude') ? '2.1.293\n' : '', stderr: '' };
  };
  const options = { dataDir, claude: { executable: 'claude' } };
  applyRuntimePin(options, {}, program, run);
  assert.equal(calls.length, 3);
  assert.equal(calls[0][0].endsWith('claude'), true);
  assert.deepEqual(calls[1].slice(0, 2), ['npm', 'install']);
  assert.ok(calls[1].some((arg) => arg.includes('claude-code@2.1.319')));
  assert.ok(calls[2].some((arg) => arg.includes('claude-agent-sdk@0.3.319')));
  applyRuntimePin(options, { CLAUDE_PATH: '/custom/claude' }, program, run);
  assert.equal(calls.filter((call) => call.some((arg) => arg.includes('claude-code@'))).length, 1);
});

test('a missing pin file is a no-op', () => {
  const root = mkdtempSync(join(tmpdir(), 'runtime-pin-'));
  try {
    const dataDir = join(root, 'state');
    mkdirSync(dataDir);
    let called = false;
    applyRuntimePin({ dataDir }, {}, root, () => {
      called = true;
      return { status: 0, stdout: '', stderr: '' };
    });
    assert.equal(called, false);
    assert.equal(readPin(dataDir), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
