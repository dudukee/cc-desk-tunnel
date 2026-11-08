import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cliPrefix, ensureWritableClaude } from '../src/writable-cli.ts';
import type { ServerOptions } from '../src/server.ts';

function layout() {
  const root = mkdtempSync(join(tmpdir(), 'writable-cli-'));
  const runtime = join(root, 'runtime');
  mkdirSync(join(runtime, 'cli', 'bin'), { recursive: true });
  writeFileSync(join(runtime, 'cli', 'bin', 'claude'), '#!/bin/sh\necho image\n');
  chmodSync(join(runtime, 'cli', 'bin', 'claude'), 0o755);
  const dataDir = join(root, 'data', 'state');
  mkdirSync(dataDir, { recursive: true });
  const options: ServerOptions = {
    token: 't',
    dataDir,
    host: '127.0.0.1',
    reverseProxy: true,
    claude: { executable: 'claude' },
  };
  return { root, runtime, dataDir, options };
}

test('the first start copies the image CLI into the data volume and runs that copy', () => {
  const { root, runtime, dataDir, options } = layout();
  try {
    const env: NodeJS.ProcessEnv = { PROXY_RUNTIME_DIR: runtime, PATH: '/usr/bin' };
    ensureWritableClaude(options, env);
    const dest = join(cliPrefix(dataDir), 'bin', 'claude');
    assert.equal(options.claude?.executable, dest);
    assert.equal(env.PATH?.split(':')[0], join(cliPrefix(dataDir), 'bin'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an existing data copy is kept, so an updated CLI is not replaced', () => {
  const { root, runtime, dataDir, options } = layout();
  try {
    const destDir = cliPrefix(dataDir);
    mkdirSync(join(destDir, 'bin'), { recursive: true });
    writeFileSync(join(destDir, 'bin', 'claude'), '#!/bin/sh\necho updated\n');
    chmodSync(join(destDir, 'bin', 'claude'), 0o755);
    ensureWritableClaude(options, { PROXY_RUNTIME_DIR: runtime, PATH: '/usr/bin' });
    assert.equal(options.claude?.executable, join(destDir, 'bin', 'claude'));
    assert.match(readFileSync(join(destDir, 'bin', 'claude'), 'utf8'), /updated/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CLAUDE_PATH is left alone', () => {
  const { root, runtime, options } = layout();
  try {
    options.claude!.executable = '/custom/claude';
    ensureWritableClaude(options, {
      PROXY_RUNTIME_DIR: runtime,
      CLAUDE_PATH: '/custom/claude',
      PATH: '/usr/bin',
    });
    assert.equal(options.claude?.executable, '/custom/claude');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
