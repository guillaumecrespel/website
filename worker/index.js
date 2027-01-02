// Cloudflare Worker of guillaumecrespel.fr: serves the static build (the ASSETS binding of
// wrangler.jsonc) with the redirects, caching and indexing rules below. No secret, no state.
//
//   http:// or www.        301 to https://guillaumecrespel.fr, same path and query
//   /                      302 to /fr/ or /en/ from Accept-Language
//   /fr, /en/cv            301 to the trailing-slash URL (the platform would answer 307)
//   unknown path           404 with the site's own page
//
// The default export must stay the only export: workerd refuses anything but handlers.

const HOST = 'guillaumecrespel.fr';
const ORIGIN = `https://${HOST}`;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Strict-Transport-Security': 'max-age=31536000',
};

const REVALIDATE = 'public, max-age=0, must-revalidate';
const HOUR = 'public, max-age=3600';
const DAY = 'public, max-age=86400';
const WEEK = 'public, max-age=604800';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** Headers of a file that exists, from its path. The first matching rule wins. */
const FILE_RULES = [
  // Hashed build assets never change.
  [/^\/_astro\//, () => ({ 'Cache-Control': IMMUTABLE })],
  // Service worker kill switch: must always be revalidated.
  [/^\/sw\.js$/, () => ({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' })],
  // For AI assistants, not for search results: noindex keeps them out of Google without
  // blocking anyone from reading them.
  [
    /^\/llms(-full)?\.txt$/,
    () => ({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': HOUR,
      'X-Robots-Tag': 'noindex',
    }),
  ],
  [/\.txt$/, () => ({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': HOUR })],
  [/\.(xml|webmanifest)$/, () => ({ 'Cache-Control': HOUR })],
  // Contact cards: text/vcard lets phones offer "add to contacts".
  [
    /\.vcf$/,
    () => ({
      'Content-Type': 'text/vcard; charset=utf-8',
      'Cache-Control': HOUR,
      'X-Robots-Tag': 'noindex',
    }),
  ],
  // The resume PDFs duplicate the /{lang}/cv/ pages: point search engines to the HTML page.
  [
    /^\/cv\/guillaume_crespel_cv_(fr|en)\.pdf$/,
    ([, lang]) => ({
      Link: `<${ORIGIN}/${lang}/cv/>; rel="canonical"`,
      'Cache-Control': DAY,
    }),
  ],
  [/\.pdf$/, () => ({ 'Cache-Control': DAY })],
  [/\.(png|jpe?g|webp|avif|gif|svg|ico)$/, () => ({ 'Cache-Control': WEEK })],
];

function fileHeaders(pathname) {
  for (const [pattern, headers] of FILE_RULES) {
    const match = pattern.exec(pathname);
    if (match) return headers(match);
  }
  return { 'Cache-Control': REVALIDATE };
}

function withHeaders(response, headers, status = response.status) {
  const merged = new Headers(response.headers);
  for (const [name, value] of Object.entries({ ...SECURITY_HEADERS, ...headers })) {
    merged.set(name, value);
  }
  return new Response(response.body, { status, headers: merged });
}

function redirect(status, location, headers = {}) {
  return withHeaders(new Response(null, { status }), { Location: location, ...headers });
}

/** The site's 404 page, asked without the visitor's validators so it is never a 304. */
async function notFound(request, env, origin) {
  const page = await env.ASSETS.fetch(new Request(`${origin}/404/`));
  const body = request.method === 'HEAD' ? null : page.body;
  return withHeaders(new Response(body, page), { 'Cache-Control': REVALIDATE }, 404);
}

export default {
  async fetch(request, env) {
    const { protocol, hostname, origin, pathname, search } = new URL(request.url);

    // Locations are concatenated, never resolved with new URL(path, origin): a path such as
    // "//evil.example" would be read as another host. Doubled slashes are collapsed as well.
    const path = pathname.replace(/\/{2,}/g, '/');
    if (hostname === `www.${HOST}` || (hostname === HOST && protocol === 'http:')) {
      return redirect(301, ORIGIN + path + search);
    }
    if (path !== pathname) return redirect(301, path + search);

    if (path === '/') {
      const english = /^en/i.test(request.headers.get('Accept-Language') ?? '');
      return redirect(302, english ? '/en/' : '/fr/', {
        Vary: 'Accept-Language',
        'Cache-Control': 'private, no-store',
      });
    }

    if (/^\/404(\.html|\/)?$/.test(path)) return notFound(request, env, origin);

    const response = await env.ASSETS.fetch(request);
    if (response.status === 404) return notFound(request, env, origin);
    if (response.status === 307) {
      return redirect(301, response.headers.get('Location'), { 'Cache-Control': HOUR });
    }
    if (!response.ok && response.status !== 304) return withHeaders(response, {});

    const headers = fileHeaders(path);
    // Social images can be read cross-origin, so they can be drawn into a canvas,
    // e.g. to set a profile banner.
    if (path.startsWith('/og/')) headers['Access-Control-Allow-Origin'] = '*';
    return withHeaders(response, headers);
  },
};
