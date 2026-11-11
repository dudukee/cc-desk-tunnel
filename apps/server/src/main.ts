import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rmSync } from 'node:fs';
import { clearServiceVariables, environmentConfig } from './config.ts';
import { removeFrpLeftovers } from './legacy.ts';

const programRoot = fileURLToPath(new URL('../../../', import.meta.url));
const { options, native, port } = environmentConfig(
  process.env,
  join(programRoot, '.local/sessions'),
);
if (native) removeFrpLeftovers();
clearServiceVariables(process.env);
// 服务、CLI 和 SDK 随镜像一起升级，禁止 CLI 自行更新。
if (native) process.env.DISABLE_AUTOUPDATER = '1';
const { createProxyServer } = await import('./server.ts');
// What a process that did not get to close left of its connections, the doors of their devices and its terminals.
if (native)
  for (const name of ['connections', 'devices', 'terminals'])
    rmSync(join(options.dataDir, name), { recursive: true, force: true });
const server = createProxyServer(options);
console.log(`Proxy ${native ? 'native' : 'simulation'} service: ${await server.listen(port)}`);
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
