import test from 'node:test';
import assert from 'node:assert/strict';
import proxy from '../workers/tmdb-proxy/src/index.js';

const origin = 'http://localhost:4173';
const request = (path, { method = 'GET', requestOrigin = origin } = {}) => new Request(`https://proxy.example${path}`, {
  method,
  headers: requestOrigin ? { Origin: requestOrigin } : {}
});

test('TMDB proxy forwards only approved requests with its server-side bearer token', async () => {
  const originalFetch = globalThis.fetch;
  let upstream;
  globalThis.fetch = async (url, options) => {
    upstream = { url: String(url), options };
    return new Response('{"results":[]}', { status: 200 });
  };
  try {
    const response = await proxy.fetch(request('/search/multi?query=Arrival&include_adult=true'), {
      TMDB_READ_ACCESS_TOKEN: 'worker-secret'
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(upstream.options.headers.Authorization, 'Bearer worker-secret');
    assert.equal(new URL(upstream.url).searchParams.get('include_adult'), 'false');
    assert.equal(new URL(upstream.url).searchParams.has('api_key'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('TMDB proxy rejects unapproved origins, methods, routes, and short search terms', async () => {
  assert.equal((await proxy.fetch(request('/trending/all/week', { requestOrigin: 'https://attacker.example' }), {})).status, 403);
  assert.equal((await proxy.fetch(request('/trending/all/week', { method: 'POST' }), { TMDB_READ_ACCESS_TOKEN: 'x' })).status, 405);
  assert.equal((await proxy.fetch(request('/configuration'), { TMDB_READ_ACCESS_TOKEN: 'x' })).status, 404);
  assert.equal((await proxy.fetch(request('/search/multi?query=x'), { TMDB_READ_ACCESS_TOKEN: 'x' })).status, 404);
});

test('TMDB proxy handles preflight and missing server credentials explicitly', async () => {
  const preflight = await proxy.fetch(request('/trending/all/week', { method: 'OPTIONS' }), {});
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
  const missingSecret = await proxy.fetch(request('/trending/all/week'), {});
  assert.equal(missingSecret.status, 503);
});
