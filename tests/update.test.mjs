import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  checkForUpdate,
  newer,
  shouldCheck,
  updateNotice,
} from '../src/update.mjs';

test('newer compares releases part by part', () => {
  assert(newer('1.2.0', '1.1.9'));
  assert(newer('1.10.0', '1.9.0'));
  assert(newer('2.0.0', '1.99.99'));
  assert(!newer('1.2.0', '1.2.0'));
  assert(!newer('1.1.0', '1.2.0'));
  assert(!newer(undefined, '1.2.0'));
  assert(!newer('1.3.0-beta.1', '1.2.0'));
});

test('the check runs only for releases, on a terminal, outside CI, unless turned off', () => {
  const terminal = { isTTY: true };
  assert(shouldCheck('1.2.0', {}, terminal));
  assert(!shouldCheck('1.2.0', {}, { isTTY: false }));
  assert(!shouldCheck('0.0.0-development', {}, terminal));
  for (const name of ['CI', 'ULTRAHOME_NO_UPDATE_CHECK', 'NO_UPDATE_NOTIFIER'])
    assert(!shouldCheck('1.2.0', { [name]: '1' }, terminal));
});

test('a day-old check asks the registry in the background, and the next run tells', async (t) => {
  const cache = fs.mkdtempSync(path.join(tmpdir(), 'ultrahome-cache-'));
  t.after(() => fs.rmSync(cache, { recursive: true, force: true }));
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ name: 'ultrahome', version: '9.0.0' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const env = {
    ...process.env,
    XDG_CACHE_HOME: cache,
    npm_config_registry: `http://127.0.0.1:${server.address().port}`,
  };
  const file = path.join(cache, 'ultrahome', 'latest.json');

  // The first run knows of nothing newer yet, and starts the check.
  assert.equal(checkForUpdate('1.2.0', env), undefined);
  for (
    let tries = 0;
    !fs.readFileSync(file, 'utf8').includes('9.0.0');
    tries++
  ) {
    assert(tries < 100, 'the background check never finished');
    await sleep(50);
  }
  assert.deepEqual(requests, ['/ultrahome/latest']);
  // The next run tells, without asking again within the day.
  assert.equal(checkForUpdate('1.2.0', env), '9.0.0');
  assert.equal(checkForUpdate('9.0.0', env), undefined);
  await sleep(200);
  assert.equal(requests.length, 1);
  assert.match(
    updateNotice('9.0.0', '1.2.0'),
    /^Ultrahome 9\.0\.0 is out, and this is 1\.2\.0\. Run npx ultrahome@latest/,
  );
});
