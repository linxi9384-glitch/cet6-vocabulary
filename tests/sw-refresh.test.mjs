import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

test('the site installs and refreshes when the PDF viewer is unavailable', async () => {
  const scope = 'https://example.test/cet6/';
  const listeners = new Map();
  const cached = new Map();
  const worker = new URL('vendor/pdfjs/pdf.worker.min.mjs', scope).href;
  const cache = {
    async addAll(requests) {
      if (requests.some(request => request.url === worker)) throw new Error('PDF worker unavailable');
      for (const request of requests) cached.set(request.url, new Response('Cached'));
    },
    match: request => cached.get(request.url),
    async put(request, response) { cached.set(request.url, response); },
  };
  const self = {
    registration: { scope },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting() {},
  };
  vm.runInNewContext(readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8'), {
    self, caches: { open: async () => cache }, Request, Response, URL, AbortSignal, AbortController,
    setTimeout, clearTimeout, fetch: async () => new Response('PDF worker'),
  });
  let result;
  listeners.get('install')({ waitUntil: promise => { result = promise; } });
  await result;
  assert.ok(cached.has(scope + 'index.html'));
  cached.clear();
  listeners.get('message')({
    data: { type: 'refresh-site' },
    source: { url: scope },
    ports: [{ postMessage: data => assert.equal(data.ok, true) }],
    waitUntil: promise => { result = promise; },
  });
  await result;
  assert.ok(cached.has(scope + 'index.html'));
  assert.ok(cached.has(scope + 'exam-data/2023-06-1.json'));
  assert.ok(!cached.has(worker));

  const request = new Request(worker);
  listeners.get('fetch')({ request, respondWith: promise => { result = promise; } });
  assert.equal(await (await result).text(), 'PDF worker');
  assert.ok(cached.has(worker));
});
