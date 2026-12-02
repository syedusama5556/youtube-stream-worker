# youtube-stream-worker

A Cloudflare Worker that lets a web page download YouTube video and audio streams so it can merge them into one MP4 in the browser.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/syedusama5556/youtube-stream-worker)

---

## Contents

1. [What it does](#what-it-does)
2. [Requirements](#requirements)
3. [Installation (local copy)](#installation-local-copy)
4. [Deployment](#deployment)
   - [Option A: one-click button](#option-a-one-click-button-easiest)
   - [Option B: Cloudflare dashboard with GitHub](#option-b-cloudflare-dashboard-with-github-auto-deploy-on-every-push)
   - [Option C: command line](#option-c-command-line)
5. [Connect the website to the Worker](#connect-the-website-to-the-worker)
6. [Test that it works](#test-that-it-works)
7. [Configuration](#configuration)
8. [Updating the Worker](#updating-the-worker)
9. [Monitoring](#monitoring)
10. [Cost](#cost)
11. [Troubleshooting](#troubleshooting)

---

## What it does

YouTube serves video and audio as separate files on `*.googlevideo.com`. A browser cannot read those files directly, because YouTube does not send CORS headers, and YouTube refuses many server IP addresses. This Worker sits in between:

1. The web page asks the Worker for a stream: `GET /?u=<base64url of the googlevideo.com URL>`, with an optional `Range` header.
2. The Worker fetches the bytes from YouTube and returns them with CORS headers.
3. The page downloads the video stream and the audio stream, then merges them into one MP4 in the browser.

Built-in protections and optimisations:

- **Only your sites can use it.** Requests must come from a site in `ALLOWED_SITES`. Anything else gets `403`, so other people cannot use up your quota.
- **Only YouTube media.** The Worker relays `https://*.googlevideo.com/videoplayback` URLs and nothing else.
- **Fast and cheap.** YouTube serves about 10 MB per request at full speed, then slows down. The Worker fetches 10 MB pieces and streams them back as one response, up to 400 MB per request. Cloudflare bills only the requests the Worker receives, so a whole stream usually costs one billed request.

---

## Requirements

- A **Cloudflare account**. The free plan works.
- A **GitHub account**, for options A and B.
- For option C or local testing only: **Node.js 18 or newer** (includes `npm`).

---

## Installation (local copy)

You only need this to edit the Worker or deploy it from your own computer.

1. Download the code:
   ```sh
   git clone https://github.com/syedusama5556/youtube-stream-worker.git
   cd youtube-stream-worker
   ```
2. Install the Cloudflare command-line tool (Wrangler):
   ```sh
   npm install
   ```
3. Optional: run it on your computer at `http://localhost:8787`:
   ```sh
   npm run dev
   ```
   When it runs locally, YouTube sees your own internet connection, not Cloudflare's.

---

## Deployment

Choose **one** option. All three give you a Worker URL like:

```
https://youtube-stream.<your-subdomain>.workers.dev/
```

Copy this URL; you need it in [Connect the website to the Worker](#connect-the-website-to-the-worker).

### Option A: one-click button (easiest)

1. Log in to the Cloudflare account you want to use.
2. Click the **Deploy to Cloudflare** button at the top of this page.
3. When asked, connect your GitHub account. Cloudflare copies this repository into your GitHub account.
4. Keep the suggested project name, or type your own.
5. Click **Deploy** and wait about one minute.
6. Copy the Worker URL shown at the end.

### Option B: Cloudflare dashboard with GitHub (auto-deploy on every push)

1. Fork this repository on GitHub, or use your own copy.
2. Log in to Cloudflare and open **Workers & Pages** in the left menu.
3. Click **Create**, then **Import a repository**.
4. Click **Connect GitHub** and allow Cloudflare to read your repositories.
5. Choose the `youtube-stream-worker` repository.
6. Check the settings:
   - **Project name:** `youtube-stream`, or any name you like
   - **Build command:** leave empty
   - **Deploy command:** `npx wrangler deploy`
   - **Branch:** `main`
7. Click **Save and Deploy** and wait about one minute.
8. Copy the Worker URL from the project page.

From now on, every push to the `main` branch deploys the new version automatically.

### Option C: command line

1. Complete [Installation](#installation-local-copy).
2. Log in to Cloudflare. A browser window opens; click **Allow**:
   ```sh
   npx wrangler login
   ```
3. Deploy:
   ```sh
   npm run deploy
   ```
4. Copy the `https://...workers.dev` URL printed at the end.

To check which account you are logged in to, run `npx wrangler whoami`. To switch accounts, run `npx wrangler logout`, then `npx wrangler login` again.

---

## Connect the website to the Worker

1. Open `js/constants.js` on the website. If the site also has a `downloader2/js/constants.js` copy, change that file too.
2. Set the Worker URL:
   ```js
   var YOUTUBE_STREAM_WORKER_URL = "https://youtube-stream.<your-subdomain>.workers.dev/";
   ```
   An empty value (`""`) turns the merge off. The **With Audio** button then opens the video without sound.
3. In `index.html`, raise the version number after `constants.js?v=` (for example `?v=20261202-2` to `?v=20261202-3`). Browsers then load the new file instead of an old cached one.
4. Upload the changed files to the live server.

---

## Test that it works

### In the browser

1. Open your website and load any YouTube video.
2. Click **With Audio** next to a quality option.
3. You should see "Downloading and merging…" with a percentage, then an MP4 download that plays with sound.

### From the command line

Replace `WORKER` with your Worker URL and `ENCODED` with a base64url-encoded googlevideo URL:

```sh
curl -s -o /dev/null -D - -H "Origin: https://your-site.com" -r 0-999 "WORKER?u=ENCODED"
```

Expected first line: `HTTP/1.1 206 Partial Content`.

Without an allowed `Origin` header, the Worker answers `403` with `X-YouTube-Relay-Error: origin`. That is correct.

---

## Configuration

All settings are at the top of `src/index.js`:

| Setting | Default | Meaning |
|---|---|---|
| `ALLOWED_SITES` | your domains | Sites allowed to use the Worker. A domain also allows all its subdomains. `localhost` is always allowed for testing. |
| `PIECE_BYTES` | 10 MB | Size of each request to YouTube. Above about 10 MB, YouTube slows the download. |
| `MAX_PIECES` | 40 | Pieces per response (40 × 10 MB = 400 MB). Keep it below 45 on the free plan, which allows 50 subrequests per request. |

The Worker name is `name` in `wrangler.toml`. It becomes part of the URL.

**Adding a new website:** add its domain to `ALLOWED_SITES`, then redeploy. The Worker refuses requests from sites that are not on the list.

---

## Updating the Worker

- **Option A or B:** edit the files on GitHub, or push changes to `main`. Cloudflare deploys automatically.
- **Option C:** edit the files on your computer, then run `npm run deploy` again.

The Worker URL stays the same after updates.

---

## Monitoring

- **Dashboard:** Cloudflare → **Workers & Pages** → your Worker → **Metrics** shows requests per day, errors and CPU time.
- **Live log:** run `npx wrangler tail` to see each request as it happens.

---

## Cost

Cloudflare bills only the requests the Worker **receives**. The Worker's own requests to YouTube and the bandwidth are free.

One merged download costs about **2 requests**: one for the video stream and one for the audio stream.

| Plan | Price | Requests included | Roughly enough for |
|---|---|---|---|
| Free | $0 | 100,000 per day | ~45,000 downloads per day |
| Workers Paid | $5 per month | 10 million per month, then $0.30 per million | ~140,000 downloads per day before extra charges |

On the free plan, once the daily limit is reached, further requests fail until 00:00 UTC. The website then offers the video without sound. Use Workers Paid if you need no daily cut-off.

See [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) for current prices.

---

## Troubleshooting

Every error response from the Worker includes an `X-YouTube-Relay-Error` header. Check it in the browser's DevTools → **Network** tab.

| Status | `X-YouTube-Relay-Error` | Meaning | What to do |
|---|---|---|---|
| 403 | `origin` | The page's site is not in `ALLOWED_SITES`. | Add the domain and redeploy. |
| 403 | `invalid-url` | The `u` value is not a valid googlevideo URL. | Check the website sends the base64url-encoded stream URL. |
| 403 | `upstream-403` | YouTube refused this link, often because it expired or is tied to another IP address. | Nothing on the Worker side. The website retries with fresh links from its fallback API. |
| 404 / 410 | `upstream-404` / `upstream-410` | The link has expired. | Reload the video on the website to get fresh links. |
| 416 | `invalid-range` | The `Range` header is malformed. | The website should send `bytes=<start>-` or `bytes=<start>-<end>`. |
| 429 | `upstream-429` | YouTube is rate-limiting. | Usually temporary. Try again later. |
| 502 | `fetch`, `redirect-limit`, `invalid-redirect` | The Worker could not reach YouTube. | Usually temporary. Try again. |
| 1027 / 429 page | none | The free plan's daily limit is used up. | Wait for 00:00 UTC, or switch to Workers Paid. |

**"Merge unavailable. Opening original…" on the website:** the merge failed and the site opened the video without sound. Check the Network tab for the Worker request and its `X-YouTube-Relay-Error` value.
