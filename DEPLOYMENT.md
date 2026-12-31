# Deployment

The site is a static Astro build served by a Cloudflare Worker, like the Brikia site. Every push to
`main` deploys it (`.github/workflows/deploy.yml`).

## How it works

1. GitHub Actions runs `pnpm test`, `pnpm build`, then `wrangler deploy`.
2. Wrangler uploads `dist/` and `worker/index.js` (configuration: `wrangler.jsonc`).
3. The Worker answers on two custom domains, `guillaumecrespel.fr` and `www.guillaumecrespel.fr`.
   Cloudflare creates their DNS records and certificates; no record to maintain by hand.

## Worker behaviour (`worker/index.js`)

- `http://` and `www.` answer `301` to `https://guillaumecrespel.fr` (path and query kept).
- `/` answers `302` to `/fr/` or `/en/` from `Accept-Language` (`Vary: Accept-Language`).
- A missing trailing slash (`/fr`, `/en/cv`) answers `301`.
- Indexing hints for files that are not pages: the resume PDFs send
  `Link: <…/{lang}/cv/>; rel="canonical"`, `llms*.txt` and `.vcf` send `X-Robots-Tag: noindex`
  (still readable by anyone, just kept out of search results).
- `/_astro/*` (hashed files) cached one year, immutable; HTML always revalidated.
- Security headers on every answer, custom `404.html`. Cloudflare compresses text by itself.
- `/sw.js` is never cached: it is a kill switch that removes the cache-first service worker
  shipped by an earlier version of the site. Keep it deployed for a few months.

These rules are tested in `worker/index.test.js` (`pnpm test`).

## Cloudflare zone settings

Cloudflare can rewrite pages on the way out. For this site, in the dashboard:

- Security → Settings → **Email Address Obfuscation**: off (it rewrites `mailto:` links and adds a
  script to every page).
- Security → Settings → **AI Crawler and Agent access policies**: allow Search, Agents and Training
  (`robots.txt` and `llms.txt` welcome them).
- **Web Analytics**: automatic setup disabled (it adds a script to every page).

## Generated assets

The resume PDFs (`public/cv/`) and social cards (`public/og/`) are generated locally and committed:

```bash
pnpm generate:assets
git add public/cv public/og
```

## Secrets

`CLOUDFLARE_API_TOKEN` must exist in the repository secrets. Create it in the Cloudflare dashboard
(My Profile → API Tokens) from the **Edit Cloudflare Workers** template, limited to the account that
holds the zone and to the zone `guillaumecrespel.fr`, then:

```bash
gh secret set CLOUDFLARE_API_TOKEN
```

## Checking locally

```bash
pnpm preview                                                # build + Worker
curl -sI -H 'Accept-Language: en' http://localhost:8787/    # 302 → /en/
```

## Troubleshooting

- Authentication error in the workflow: check the `CLOUDFLARE_API_TOKEN` secret.
- Bad release: `pnpm exec wrangler rollback` puts the previous version back.
- Runtime problem: `pnpm exec wrangler tail`.
