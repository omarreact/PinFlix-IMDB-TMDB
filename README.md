# PinFlix

PinFlix is a responsive movie and TV discovery web app. It uses TMDB for catalogue metadata, keeps a watchlist and episode history in the browser, and opens playback in the existing third-party iframe providers. PinFlix does not host, distribute, or verify video streams.

## What it includes

- Trending catalogue, search, movie/series filters, title details, official trailer links, and TV season/episode selection.
- Featured title, continue-watching rail, responsive poster cards, keyboard-accessible navigation, and reduced-motion support.
- Browser-local watchlist and playback history; no account or cross-device sync.
- Restricted iframe sandbox by default, with clearly confirmed session-only compatibility mode.
- Offline catalogue snapshot for discovery and details when TMDB is unavailable.
- Optional Cloudflare Worker metadata proxy for keeping a TMDB Read Access Token out of the browser.

## Development

Node.js 20+ is supported.

```sh
npm run check
npm run build
npm run dev
```

`npm run build` creates the deployable `dist/` directory, fetches a TMDB snapshot, and embeds it in the page for resilient first load. The build currently uses the intentionally public TMDB v3 development key in `assets/js/dev-config.js`; browser-delivered keys are not secrets. Never put a TMDB Read Access Token in frontend files or public GitHub Actions variables.

`npm run dev` serves `dist/` at `http://127.0.0.1:4173` (override with `npm run dev -- --port=4174`). Rebuild after changing source files or catalogue data.

## Optional private metadata proxy

The static app works without the proxy. To use a private TMDB Read Access Token at runtime:

1. Deploy `workers/tmdb-proxy` with Wrangler and set the secret interactively:

   ```sh
   cd workers/tmdb-proxy
   npx wrangler secret put TMDB_READ_ACCESS_TOKEN
   npx wrangler deploy
   ```

2. Set `TMDB_PROXY_BASE_URL` in `assets/js/config.js` to the HTTPS root URL of the deployed Worker. For a Worker path mounted at `/api`, include `/api` in the URL.
3. Keep `ALLOWED_ORIGINS` in `workers/tmdb-proxy/src/index.js` aligned with the exact deployed site origin. Add your local development port if it differs from `4173`.
4. If you use a custom Worker hostname, add that hostname to the page's Content Security Policy `connect-src` in `index.html`.
5. Apply Cloudflare rate limiting to the public Worker endpoint and review TMDB usage. CORS origin checks are browser policy, not authentication; a public static app cannot make a public endpoint private.

The proxy allows only the app's trending, multi-search, title-details, and TV-season metadata routes. It never accepts arbitrary upstream URLs or exposes the Worker secret. The build-time offline catalogue still uses the public v3 development key unless the build pipeline is separately configured to use a protected build credential.

## Deployment and limitations

The frontend is static and can deploy to GitHub Pages or Vercel (`dist/`). The optional Worker is a separate metadata backend; there is no app database, user login, upload, transcoding, or video hosting. Playback availability, safety, and licensing are controlled by the external iframe providers. Try another server is manual because a cross-origin frame cannot reliably report playback health.

TMDB provides metadata and images; PinFlix is not endorsed or certified by TMDB.
