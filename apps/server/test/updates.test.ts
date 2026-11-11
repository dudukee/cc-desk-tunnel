import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import type { ServiceUpdate } from '@cc-desk-tunnel/protocol';
import { ServiceUpdates, isNewer, serviceVersion } from '../src/updates.ts';

async function feed(t: TestContext, tag: unknown, status = 200) {
  const requests: { url: string; authorization?: string }[] = [];
  const server = createServer((request, response) => {
    requests.push({ url: request.url!, authorization: request.headers.authorization });
    response.writeHead(status).end(JSON.stringify({ tag_name: tag }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const states: ServiceUpdate[] = [];
  const updates = new ServiceUpdates(
    {
      repository: 'owner/name',
      token: 'read-only-token',
      api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    },
    (state) => states.push(state),
  );
  t.after(() => updates.stop());
  return { requests, states, updates };
}

test('version comparison is numeric', () => {
  assert.equal(isNewer('0.10.0', '0.9.9'), true);
  assert.equal(isNewer('1.0.0', '1.0.0'), false);
  assert.equal(isNewer('0.2.1', '0.2.10'), false);
});

test('a newer release only reports a host image upgrade and never fetches assets', async (t) => {
  const f = await feed(t, 'v99.0.0');
  await Promise.all([f.updates.check(), f.updates.check()]);
  assert.deepEqual(
    f.states.map((state) => state.state),
    ['checking', 'manual'],
  );
  assert.equal(f.updates.state.latest, '99.0.0');
  assert.deepEqual(f.requests, [
    { url: '/repos/owner/name/releases/latest', authorization: 'Bearer read-only-token' },
  ]);
});

test('the same or an older release offers nothing', async (t) => {
  for (const tag of [serviceVersion(), 'v0.0.1']) {
    const f = await feed(t, tag);
    await f.updates.check();
    assert.equal(f.updates.state.state, 'idle');
    assert.ok(f.updates.state.checkedAt);
  }
});

test('an unreachable release or malformed tag reports a failed check', async (t) => {
  for (const [tag, status, message] of [
    ['v99.0.0', 403, /403/],
    ['latest', 200, /版本号/],
    [null, 200, /版本号/],
  ] as const) {
    const f = await feed(t, tag, status);
    await f.updates.check();
    assert.equal(f.updates.state.state, 'failed');
    assert.match(f.updates.state.detail!, message);
  }
});

test('starting and stopping the tracker makes no immediate download or filesystem change', async (t) => {
  const f = await feed(t, 'v99.0.0');
  f.updates.start();
  f.updates.stop();
  assert.deepEqual(f.requests, []);
  assert.deepEqual(f.updates.state, { state: 'idle' });
});
