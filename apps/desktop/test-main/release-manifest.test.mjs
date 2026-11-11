import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const version = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')).version;
const files = [
  `cc-desk-tunnel-server-${version}.tar.gz`,
  `ccdt-${version}-linux-x64.tar.gz`,
  `ccdt-${version}-mac-arm64.tar.gz`,
  'install.sh',
  'install-ccdt.sh',
  'install-ccdt.ps1',
];

test('the CLI/server release has a manifest usable by older clients without desktop installers', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'ccdt-release-manifest-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const name of files) writeFileSync(join(directory, name), name);
  execFileSync(process.execPath, [
    join(root, 'scripts/release-manifest.mjs'),
    directory,
    '--cli-server',
  ]);
  const manifest = JSON.parse(readFileSync(join(directory, 'release.json'), 'utf8'));
  assert.equal(manifest.version, version);
  assert.equal(
    manifest.runtime,
    Number(readFileSync(join(root, 'deploy/docker/runtime-level'), 'utf8')),
  );
  assert.ok(manifest.runtime > 2, 'older images must report a manual host upgrade');
  assert.deepEqual(
    manifest.files.map((file) => file.name),
    files,
  );
  const sums = readFileSync(join(directory, 'SHA256SUMS'), 'utf8');
  for (const file of manifest.files) {
    const body = readFileSync(join(directory, file.name));
    assert.equal(file.size, body.length);
    assert.equal(file.sha256, createHash('sha256').update(body).digest('hex'));
    assert.ok(sums.includes(`${file.sha256}  ${file.name}\n`));
  }
});
