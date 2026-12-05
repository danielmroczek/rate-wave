<div align="center">

<img src="public/icons/icon-192.png" alt="rate-wave icon" width="96" />

# rate-wave

A simple web app for listening to and rating music recordings on a five-star scale — with BPM tapping and waveform visualizations, straight in the browser.

**Fully static PWA · zero backend**

</div>

---

## Why rate-wave?

Most players lock your ratings inside their own library database. rate-wave does the opposite: your ratings live **in the files themselves**. And because it's a static web app, there is nothing to install and nothing to run — just open it.

- **Rate with 5 stars** — ratings are written into the MP3 files as ID3 tags, so they stay with your music wherever the files go.
- **Tap the tempo** — tap-out a track's BPM with a button; it gets saved into the file as a tag too.
- **Waveform per track** — clickable waveform for quick scrubbing and previewing.
- **Your files, your place** — use a pCloud account or a local folder as the music source.
- **Works everywhere** — responsive PWA you can install on desktop and Android.

## How it works

1. **Connect a source** — sign in to pCloud (OAuth) or pick a local folder; the library listing is cached so it loads instantly next time. The pCloud root folder you choose is remembered on the device, so the next sign-in reuses it (after a quick existence check) instead of asking again.
2. **Browse and play** — filter by year folder, search by filename, sort by name, rating, tempo, or last played.
3. **Lazy tag read** — stars for visible tracks are read without downloading files: fetches ~8 KB ID3 heads through the batch `POST /head` proxy, parses them with `music-metadata` in a web worker (POPM rating: WMP frame wins, otherwise the highest byte of other frames; ReplayGain is stored in the cache for later use), then backfills the rest of the library in the background while you scroll.
4. **Rate and tag** — click a star (or press `1`–`5`; `0` clears) and the stars update instantly. In the background the file is fetched through the READ-PROXY, its ID3v2.3 `POPM` frame is rewritten in the Windows Media Player convention (owner `Windows Media Player 9 Series`, WMP rating bytes, other frames and the audio untouched), and uploaded back over the same `fileid`. Saves run one at a time in click order. If the network is down or a save fails transiently, the rating is queued in IndexedDB and stays visible with a ⏳ until it is confirmed; the queue is flushed at startup, after every successful save, and manually via `window.flush`, always oldest-first with last-write-wins per track. A hard failure (e.g. the file changed since it was queued) rolls the optimistic stars back to the last confirmed state and reports it.
5. **Tap the tempo** — press **TAP** (or `T`) to the beat: from the third tap on, the app shows the BPM computed from the last four intervals (±1 BPM). A pause longer than two seconds starts a fresh attempt. A moment after the last tap the value is written to the file as a `TXXX` frame (description `bpm`, integer value) through the same rewrite-and-upload flow as ratings, and appears in the list's Tempo column and Tempo sort.
6. **Resume anywhere** — the app remembers your session, restoring the last track and playback position on every visit.

Ratings use the `POPM` tag in the Windows Media Player convention, so any compatible player (WMP, foobar2000, MusicBee, Mp3tag, Poweramp…) reads and writes the same stars. Nothing is deleted from your files — only the rating-related tag is touched.

> [!NOTE]
> The app runs entirely in your browser (Chrome desktop / Android). Opening it from a `file://` URL is not supported — use the dev server or the hosted build.

## Getting started

Prerequisites: **Node.js 20+** and npm.

```bash
git clone https://github.com/danielmroczek/rate-wave.git
cd rate-wave
npm install
npm run dev
```

Open `http://localhost:5173/` and connect a music source.

### Commands

| Command                        | What it does                                             |
| ------------------------------ | -------------------------------------------------------- |
| `npm run dev`                  | dev server (Vite+, HMR)                                  |
| `npm run build`                | production build → `dist/` (static, `base: /rate-wave/`) |
| `npm run preview`              | preview the production build                             |
| `npm test`                     | tests (Vitest; IDB schema on `fake-indexeddb`)           |
| `npm run check`                | format + lint + type-check (oxfmt/oxlint)                |
| `npm run fmt` / `npm run lint` | individual steps                                         |

## Project structure

```
index.html            — app shell (topbar / toolbar / viewport / player)
oauth.html            — static landing page for the pCloud OAuth redirect
public/
  manifest.webmanifest — PWA manifest (standalone, SVG/PNG icons)
  sw.js                — service worker (build-time app-shell precache)
  icons/               — favicon + PWA icons (generated by scripts/make-pwa-icons.mjs)
src/
  main.js              — boot: open DB, pCloud auth, sign-out, counters, data reset, SW registration
  theme.css            — FLAT/METRO styling (background layers, no borders)
  auth/
    auth-flow.js       — initAuth, handleOAuthReturn (network-aware error handling)
    oauth.js           — state generation/verification, auth URL builder (anty-CSRF)
    oauth-page.js      — Vite page entry for oauth.html (prod OAuth redirect)
    pcloud-api.js      — pCloud API calls (network vs auth error tagging)
    token-store.js     — token persistence: localStorage + IDB mirror (spec §4)
    auth.test.js       — unit tests for auth flows
  store/db.js          — IndexedDB `rate-wave` v1: 6 stores + full data reset
  store/db.test.js     — schema & reset tests
  ratings/
    rating-controller.js — optimistic rating writes: proxy bytes → ID3 rewrite → uploadfile, serialized; queue + flush
    pending-ratings.js   — `pending-ratings` store: one record per track (LWW), ordered by createdAt
    star-control.js      — five-star control shared by the list and the player (with the ⏳ mark)
  tags/
    id3-writer.js        — ID3v2.3 POPM rewrite (WMP owner/bytes, remove = drop frame, foreign frames kept)
vite.config.js         — base /rate-wave/, MPA (index + oauth), SW precache plugin
worker/
  src/worker.js        — READ-PROXY (Cloudflare Worker): /getfilelink passthrough
                         + /stream bajtów z ACAO; rate-limit ≤12 zaległych getfilelink;
  test/worker-test.js  — unit testy workera (node:test, `node test/worker-test.js`)
  wrangler.jsonc       — config workera (workers.dev, ALLOWED_ORIGINS)
```

The whole data layer is **IndexedDB** (`rate-wave` v1): settings, sources, library listing, track metadata (rating, gain, waveform peaks, last-played), an offline rating queue, and the current session. "Clear all data" is a single button away — it deletes the database and `localStorage`; your files on pCloud are never touched.

## Stack

**Vite+** ([viteplus.dev](https://viteplus.dev)) — one unified toolchain: Vite (v8, Rolldown), Vitest, oxlint and oxfmt in a single `vite-plus` devDependency. Vanilla-JS ES modules, no framework.

Deployment is a plain static build on **GitHub Pages** ([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)); file downloads go through a small **READ-PROXY** (Cloudflare Worker) that also serves byte ranges. For the full picture see the [specification](docs/spec.md) and the [glossary](docs/CONTEXT.md).

### READ-PROXY worker

`fetch()` reads of track bytes (ID3 tag reads, waveform, ReplayGain, rating rewrite) and playback go through the READ-PROXY Cloudflare Worker ([`worker/`](worker/)) — pCloud file hosts never return `Access-Control-Allow-Origin`, so browsers can't fetch those bytes directly, and pCloud download links are IP-bound (picking the link from the Worker's `/getfilelink` and playing it from the browser yields `410 Gone`). Every client request carries the token in the request body and uses the negotiated method (`QUERY` when the proxy supports it, `POST` otherwise); playback fetches the small MP3 as a Blob and plays it from a Blob URL, so the token never appears in any app URL.

Endpoints (auth is a passthrough of the user's own OAuth token; see [ADR 0001](docs/adr/0001-read-proxy-auth.md)). JS callers send the token in the **request body** (`application/x-www-form-urlencoded`) so it never lands in a URL ([#18](https://github.com/danielmroczek/rate-wave/issues/18)). The body-carrying method is negotiated at startup ([#20](https://github.com/danielmroczek/rate-wave/issues/20)): the app probes `QUERY /health` and prefers **`QUERY`** (safe, idempotent method with a body), falling back to **`POST`**. A `405`/`501` on a real request retries that request as `POST` and pins the session to `POST`; transient failures (network, `403`/`429`/`5xx`) fall back for that request only, so `QUERY` is not lost to a blip.

| Endpoint                                                        | What it does                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `QUERY\|POST /getfilelink` — form `access_token=&fileid=…`      | calls pCloud `getfilelink`, returns the file link + `expires` (worker is stateless, holds no secrets)                                                                                                                                                                                                                                          |
| `GET /stream?url=…`                                             | fetches bytes from the pCloud file host and streams them with `Access-Control-Allow-Origin`; forwards `Range` (206 Partial Content). No token involved.                                                                                                                                                                                        |
| `QUERY\|POST /stream` — form `access_token=&fileid=…`           | generates the link in the same invocation (retry loop over fresh links × all `hosts[]`) and streams the bytes — used for all JS byte reads and playback (Blob); forwards `Range`                                                                                                                                                               |
| `GET /stream?fileid=…&access_token=…`                           | legacy only: pre-#18 PWA clients still cached in browsers; no current client emits this URL and it will be removed after cache rollover                                                                                                                                                                                                        |
| `QUERY\|POST /head` — body `{"fileids":[…],"access_token":"…"}` | batch ID3 head prefetch: up to **20 fileids**, fetches the first 8 KB of each (`Range: bytes=0-8191`) with per-file IP-binding retry, 12 concurrent fetches; streams **NDJSON** (`application/x-ndjson`) line per file as soon as it's ready: `{"fileid":123,"status":"ok","bytesBase64":"…"}` or `{"fileid":123,"status":"error","code":"…"}` |
| `GET\|QUERY /health`                                            | smoke check; `QUERY` doubles as the capability probe                                                                                                                                                                                                                                                                                           |

Guards: allowed-origin list (`ALLOWED_ORIGINS` in `wrangler.jsonc`), target host limited to `*.pcloud.com` (no token in file URLs), in-memory limit of 12 outstanding `getfilelink` calls per token → `429`. Batch size on `/head` is capped at 20 (2 subrequests per file ≈ 40, within the 50-subrequests-per-invocation free-plan limit). Tokens are never logged.

Method negotiation lives in [`src/api/proxy-capability.js`](src/api/proxy-capability.js): `detectProxyMethod()` starts at boot without blocking it (until it resolves the client uses `POST`; from then on every request reads the negotiated method), `200` settles on `QUERY` while only `405`/`501` settle on `POST` — any other probe failure stays retryable — and `demoteProxyMethod()` pins the session to `POST` after a definitive refusal. Because `QUERY` is not CORS-safelisted, it triggers a preflight — the worker advertises it in `Access-Control-Allow-Methods`.

Auth storage: the OAuth token lives in `localStorage` (`rate-wave.pcloud.token`, mirrored into IndexedDB for the service worker) and pCloud tokens **do not expire** — there is no refresh flow. “Sign out” calls pCloud `deletetoken` (best-effort) and then removes the local copy; “Clear all data” wipes both stores.

Local development: from the repo root, `npm install && npm run dev` starts **both** the Vite app (`http://localhost:5173`) and the wrangler read-proxy (`http://localhost:8787`, needed by the player's `/stream` endpoint). Alternatively run only the app with `npm run dev:app` or only the worker with `cd worker && npm run dev`. The app points at the proxy with `VITE_RW_PROXY_URL`. Deployment runs on pushes to `main` touching `worker/**` ([`deploy-worker.yml`](.github/workflows/deploy-worker.yml)) and needs the `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` repo secrets.

> [!NOTE]
> pCloud file links are **IP-bound** (undocumented: a link returns HTTP 410 "generated for another IP address" when fetched from a different IP). Use `QUERY`/`POST /stream` with `fileid` in the body — it regenerates the link and retries across all `hosts[]` in one invocation (~85% per-request success; failures surface as `pcloud_link_unavailable`). Playback downloads the track as a Blob first (average file ~1.6 MB) and plays it from a Blob URL. Details in [the probe research](docs/research/probe-origin-read-proxy.md).

## Status

> [!WARNING]
> **In active development.** The foundation (DB schema, app shell, PWA, icons), pCloud library, playback, lazy tag reads, the rating write path, the offline rating queue, sorting/search (`#12`), BPM tapping/tagging (`#13`) and keyboard shortcuts are in place; waveforms, ReplayGain, network detection and Background Sync are being added ticket by ticket — see [GitHub Issues](https://github.com/danielmroczek/rate-wave/issues).

At the moment only the pCloud redirect URI registered in production works with the deployed app: `https://danielmroczek.github.io/rate-wave/oauth.html` (the Pages URL at the repo root is on pCloud's exact-match whitelist and needs `…/rate-wave/oauth.html` appended — details in [the registration research](docs/research/pcloud-register-app.md)).
