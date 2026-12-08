const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { startStack, makeApi, ALLOWED_ORIGIN } = require('./helpers');

let stack, api;

before(async () => {
    stack = await startStack();
    api = makeApi(stack.base);
});
after(() => stack.stop());

test('the React app\'s origin is allowed', async () => {
    const r = await api('GET', '/', { headers: { Origin: ALLOWED_ORIGIN } });
    assert.equal(r.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
});

test('any other origin gets no CORS header, so the browser blocks the response', async () => {
    const r = await api('GET', '/', { headers: { Origin: 'https://evil.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('the preflight for a cross-origin vote is answered only for the allowed origin', async () => {
    const preflight = (origin) => api('OPTIONS', '/api/vote/cast', {
        headers: {
            Origin: origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'authorization,content-type',
        },
    });

    const ok = await preflight(ALLOWED_ORIGIN);
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);

    const evil = await preflight('https://evil.example');
    assert.equal(evil.headers.get('access-control-allow-origin'), null);
});
