import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { releaseFiles } from '../../../scripts/release-manifest.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const version = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8')).version;
const cliFiles = [
  `cc-desk-tunnel-server-${version}.tar.gz`,
  `ccdt-${version}-windows-x64.zip`,
  `ccdt-${version}-linux-x64.tar.gz`,
  `ccdt-${version}-linux-arm64.tar.gz`,
  `ccdt-${version}-mac-arm64.tar.gz`,
  `ccdt-${version}-mac-x64.tar.gz`,
  'install.sh',
  'install-ccdt.sh',
  'install-ccdt.ps1',
];

for (const cliOnly of [true, false])
  test(`the ${cliOnly ? 'CLI/server' : 'desktop'} release has a complete, verified manifest`, (t) => {
    const directory = mkdtempSync(join(tmpdir(), 'ccdt-release-manifest-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const files = cliOnly ? cliFiles : releaseFiles(version);
    for (const name of files) writeFileSync(join(directory, name), name);
    const args = [join(root, 'scripts/release-manifest.mjs'), directory];
    if (cliOnly) args.push('--cli-server');
    const generate = () => execFileSync(process.execPath, args, { stdio: 'pipe' });
    generate();
    const manifest = JSON.parse(readFileSync(join(directory, 'release.json'), 'utf8'));
    assert.equal(manifest.version, version);
    assert.equal(
      manifest.runtime,
      Number(readFileSync(join(root, 'deploy/docker/runtime-level'), 'utf8')),
    );
    assert.equal(
      manifest.protocol,
      Number(
        /PROTOCOL_VERSION = (\d+)/.exec(
          readFileSync(join(root, 'packages/protocol/src/index.ts'), 'utf8'),
        )[1],
      ),
    );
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
    // 缺包或多出未经约定的文件时不能生成发布清单。
    for (const name of ['release.json', 'SHA256SUMS', files[0]]) rmSync(join(directory, name));
    assert.throws(generate, /Expected/);
    writeFileSync(join(directory, files[0]), files[0]);
    writeFileSync(join(directory, 'unexpected.exe'), 'unexpected');
    assert.throws(generate, /Expected/);
  });
