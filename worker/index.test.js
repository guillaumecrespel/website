import assert from 'node:assert/strict';
import { test } from 'node:test';

import worker from './index.js';

const SITE = 'https://guillaumecrespel.fr';

const FILES = {
  '/fr/': 'text/html; charset=utf-8',
  '/404/': 'text/html; charset=utf-8',
  '/llms.txt': 'text/plain',
  '/robots.txt': 'text/plain',
  '/sw.js': 'text/javascript',
  '/sitemap-index.xml': 'application/xml',
  '/_astro/app.abc123.css': 'text/css',
  '/cv/guillaume_crespel_cv_en.pdf': 'application/pdf',
  '/fr/guillaume-crespel.vcf': 'text/x-vcard',
  '/og/guillaume-crespel-fr.png': 'image/png',
};

// The ASSETS binding with `force-trailing-slash`: 307 to the slash form, 404 for the rest.
const env = {
  ASSETS: {
    fetch: async (request) => {
      const { pathname, search } = new URL(request.url);
      if (FILES[pathname]) {
        return new Response('body', { headers: { 'Content-Type': FILES[pathname] } });
      }
      if (FILES[`${pathname}/`]) {
        return new Response(null, {
          status: 307,
          headers: { Location: `${pathname}/${search}` },
        });
      }
      return new Response('Not found', { status: 404 });
    },
  },
};

const get = (url, init) => worker.fetch(new Request(url, init), env);

test('http and www go to the bare https domain in one hop, path and query kept', async () => {
  for (const url of [
    'http://guillaumecrespel.fr/fr/cv/?x=1',
    'http://www.guillaumecrespel.fr/fr/cv/?x=1',
    'https://www.guillaumecrespel.fr/fr/cv/?x=1',
  ]) {
    const response = await get(url);
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('Location'), `${SITE}/fr/cv/?x=1`);
  }
});

test('a doubled slash never becomes a redirect to another host', async () => {
  for (const [url, location] of [
    [`${SITE}//evil.example/fr`, '/evil.example/fr'],
    ['https://www.guillaumecrespel.fr//evil.example', `${SITE}/evil.example`],
  ]) {
    const response = await get(url);
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('Location'), location);
  }
});

test('/ negotiates the language, French by default, and is never cached', async () => {
  for (const [language, location] of [
    ['en-US,en;q=0.9', '/en/'],
    ['fr-FR,fr;q=0.9,en;q=0.8', '/fr/'],
    ['de', '/fr/'],
    [undefined, '/fr/'],
  ]) {
    const response = await get(`${SITE}/`, {
      headers: language ? { 'Accept-Language': language } : {},
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('Location'), location);
    assert.equal(response.headers.get('Vary'), 'Accept-Language');
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  }
});

test('a missing trailing slash is a permanent redirect', async () => {
  const response = await get(`${SITE}/fr?x=1`);
  assert.equal(response.status, 301);
  assert.equal(response.headers.get('Location'), '/fr/?x=1');
});

test('unknown paths and the 404 page itself answer 404', async () => {
  for (const path of ['/nope', '/_astro/nope.js', '/404', '/404/', '/404.html']) {
    const response = await get(SITE + path);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get('Content-Type'), /^text\/html/);
    assert.equal(response.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
  }
});

test('each kind of file gets its cache and indexing headers', async () => {
  const expected = {
    '/fr/': { 'Cache-Control': 'public, max-age=0, must-revalidate' },
    '/_astro/app.abc123.css': { 'Cache-Control': 'public, max-age=31536000, immutable' },
    '/sw.js': { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' },
    '/robots.txt': { 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': null },
    '/llms.txt': {
      'Cache-Control': 'public, max-age=3600',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Robots-Tag': 'noindex',
    },
    '/sitemap-index.xml': { 'Cache-Control': 'public, max-age=3600' },
    '/fr/guillaume-crespel.vcf': {
      'Content-Type': 'text/vcard; charset=utf-8',
      'X-Robots-Tag': 'noindex',
    },
    '/cv/guillaume_crespel_cv_en.pdf': {
      Link: `<${SITE}/en/cv/>; rel="canonical"`,
      'Cache-Control': 'public, max-age=86400',
    },
    '/og/guillaume-crespel-fr.png': {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=604800',
    },
  };
  for (const [path, headers] of Object.entries(expected)) {
    const response = await get(SITE + path);
    assert.equal(response.status, 200, path);
    for (const [name, value] of Object.entries(headers)) {
      assert.equal(response.headers.get(name), value, `${path} ${name}`);
    }
  }
});

test('every answer carries the security headers', async () => {
  for (const url of [
    `${SITE}/`,
    `${SITE}/fr`,
    `${SITE}/fr/`,
    `${SITE}/nope`,
    'https://www.guillaumecrespel.fr/',
  ]) {
    const { headers } = await get(url);
    assert.equal(headers.get('X-Content-Type-Options'), 'nosniff', url);
    assert.equal(headers.get('X-Frame-Options'), 'DENY', url);
    assert.equal(headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin', url);
    assert.equal(headers.get('Strict-Transport-Security'), 'max-age=31536000', url);
    assert.ok(headers.get('Permissions-Policy'), url);
  }
});
