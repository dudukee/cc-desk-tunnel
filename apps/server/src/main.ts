import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rmSync } from 'node:fs';
import { clearServiceVariables, environmentConfig } from './config.ts';
import { removeFrpLeftovers } from './legacy.ts';
import { applyRuntimePin } from './runtime-pin.ts';
import { ensureWritableClaude } from './writable-cli.ts';

const programRoot = fileURLToPath(new URL('../../../', import.meta.url));
const { options, native, port } = environmentConfig(
  process.env,
  join(programRoot, '.local/sessions'),
);
const programDir = process.env.PROXY_PROGRAM_DIR;
if (native) removeFrpLeftovers();
if (native) ensureWritableClaude(options);
if (native && (process.env.PROXY_RUNTIME_DIR || process.env.PROXY_PROGRAM_DIR))
  applyRuntimePin(options, process.env, programRoot);
clearServiceVariables(process.env);
const { createProxyServer } = await import('./server.ts');
// What a process that did not get to close left of its connections, the doors of their devices and its terminals.
if (native)
  for (const name of ['connections', 'devices', 'terminals'])
    rmSync(join(options.dataDir, name), { recursive: true, force: true });
const server = createProxyServer(options);
console.log(`Proxy ${native ? 'native' : 'simulation'} service: ${await server.listen(port)}`);
// The entry script counts starts of an upgraded program and gives up on it after three that did not get here.
if (programDir) rmSync(join(programDir, 'attempts'), { force: true });
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await server.close();
}
process.on('SIGINT', () => {
  void stop();
});
process.on('SIGTERM', () => {
  void stop();
});
