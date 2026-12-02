# youtube-stream-worker

A Cloudflare Worker that relays YouTube media streams (`*.googlevideo.com`) with CORS headers, so a web page can download a video stream and an audio stream and merge them in the browser.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/syedusama5556/youtube-stream-worker)

## How it works

- `GET /?u=<base64url of a googlevideo.com URL>` with an optional `Range` header.
- Only pages on the sites listed in `ALLOWED_SITES` (in `src/index.js`) can use it. Requests from other origins get `403`.
- YouTube serves about 10 MB per request at full speed, so the Worker fetches 10 MB pieces and streams them back as one response, up to 400 MB per request. A whole stream usually costs one billed request.
- Errors carry an `X-YouTube-Relay-Error` header, for example `upstream-403` when YouTube refuses the link.

## Deploy

One click: use the **Deploy to Cloudflare** button above.

From the command line:

```sh
npm install
npx wrangler login
npx wrangler deploy
```

After deploying, put the Worker URL (for example `https://youtube-stream.<your-subdomain>.workers.dev/`) into `YOUTUBE_STREAM_WORKER_URL` in the site's `js/constants.js`.

## Configuration

- **Allowed sites:** edit `ALLOWED_SITES` in `src/index.js`. `localhost` is always allowed for testing.
- **Worker name:** `name` in `wrangler.toml`.

## Cost

Cloudflare bills incoming requests only. One merged download costs about 2 requests (one for the video, one for the audio). The free plan allows 100,000 requests a day; Workers Paid ($5/month) includes 10 million a month.
