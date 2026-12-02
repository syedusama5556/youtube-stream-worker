// YouTube media relay for the "With Audio" merge.
//
// The browser cannot read googlevideo.com responses (no CORS headers) and
// YouTube refuses many datacenter server IPs, so this Worker fetches the
// requested bytes and returns them with CORS headers for our own sites.
//
// GET /?u=<base64url googlevideo URL>   (Range header honoured)
//
// Cost and speed: YouTube serves ~10 MB per request at full speed and then
// throttles (measured: 10 MB in 5.6 s, 20 MB in 49 s). Cloudflare bills the
// requests a Worker receives, not the subrequests it makes. So one incoming
// request is answered with up to MAX_PIECES pieces of 10 MB, each fetched from
// YouTube separately and streamed back as one response. A whole video or
// audio stream then costs ~1 billed request instead of one per 10 MB.

const PIECE_BYTES = 10 * 1024 * 1024;
// Free plan: 50 subrequests per request. One redirect hop plus one fetch per
// piece stays well inside that.
const MAX_PIECES = 40;
const MAX_REDIRECTS = 5;

// Sites allowed to use the relay (exact host or any subdomain).
const ALLOWED_SITES = [
  "aquapp.net", "acethinker.ai", "acethinker.jp", "acethinker.cn", "acethinker.tw",
  "snapdf.com", "findmp3.net", "urlmp4.net", "saveavideo.net", "mediau.io",
  "downloadavideo.com",
];

function allowedOrigin(origin) {
  if (!origin) return null;
  try {
    const { protocol, hostname } = new URL(origin);
    if ((protocol === "http:" || protocol === "https:") &&
        (hostname === "localhost" || hostname === "127.0.0.1")) return origin;
    if (protocol !== "https:") return null;
    return ALLOWED_SITES.some((site) => hostname === site || hostname.endsWith("." + site)) ? origin : null;
  } catch {
    return null;
  }
}

function isGoogleVideo(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.port === "" && url.pathname === "/videoplayback" &&
      !url.username && !url.password &&
      /^(?:[a-z0-9-]+\.)*googlevideo\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}

function decodeTarget(encoded) {
  if (!encoded || encoded.length > 12000 || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    return atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  } catch {
    return null;
  }
}

// Returns { start, end } (end null = to the end of the file), or null.
function parseRange(header) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header || "bytes=0-");
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] === "" ? null : Number(match[2]);
  if (!Number.isSafeInteger(start) || (end !== null && (!Number.isSafeInteger(end) || end < start))) return null;
  return { start, end };
}

function respond(status, reason, cors) {
  return new Response("YouTube media stream is unavailable.", {
    status,
    headers: { ...cors, "Content-Type": "text/plain; charset=utf-8", "X-YouTube-Relay-Error": reason },
  });
}

// Fetches one byte range, following googlevideo.com redirects. Returns the
// final response and the URL that served it (reused for later pieces).
async function fetchPiece(target, method, start, end) {
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(target, {
      method,
      headers: { Range: `bytes=${start}-${end}` },
      redirect: "manual",
    });
    if (response.status < 300 || response.status >= 400) return { response, target };

    const next = response.headers.get("Location");
    response.body?.cancel();
    if (!next) return { response, target };
    target = new URL(next, target).href;
    if (!isGoogleVideo(target)) throw new Error("invalid-redirect");
  }
  throw new Error("redirect-limit");
}

export default {
  async fetch(request, env, ctx) {
    const origin = allowedOrigin(request.headers.get("Origin"));
    const cors = {
      "Cache-Control": "private, no-store, no-transform",
      "Vary": "Origin",
      ...(origin ? {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, X-YouTube-Relay-Error",
      } : {}),
    };

    if (request.method === "OPTIONS") {
      if (!origin) return new Response(null, { status: 403 });
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
          "Access-Control-Allow-Headers": "Range",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    if (request.method !== "GET" && request.method !== "HEAD") return respond(405, "method", cors);
    // Browsers always send Origin on these cross-origin fetches; without an
    // allowed one this would just be an open proxy.
    if (!origin) return respond(403, "origin", cors);

    const source = decodeTarget(new URL(request.url).searchParams.get("u"));
    if (!source || !isGoogleVideo(source)) return respond(403, "invalid-url", cors);

    const range = parseRange(request.headers.get("Range"));
    if (!range) return respond(416, "invalid-range", cors);

    const firstEnd = range.end === null
      ? range.start + PIECE_BYTES - 1
      : Math.min(range.end, range.start + PIECE_BYTES - 1);

    let first;
    try {
      first = await fetchPiece(source, request.method, range.start, firstEnd);
    } catch (error) {
      return respond(502, error.message === "redirect-limit" || error.message === "invalid-redirect" ? error.message : "fetch", cors);
    }
    const upstream = first.response;

    if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
      upstream.body?.cancel();
      const status = [403, 404, 410, 429].includes(upstream.status) ? upstream.status : 502;
      return respond(status, "upstream-" + upstream.status, cors);
    }

    const headers = new Headers(cors);
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Accept-Ranges", "bytes");

    // Anything but a sized 206 is passed through unchanged.
    const total = Number(/\/(\d+)$/.exec(upstream.headers.get("Content-Range") || "")?.[1]);
    if (upstream.status !== 206 || !Number.isSafeInteger(total) || request.method === "HEAD") {
      for (const name of ["Content-Length", "Content-Range"]) {
        const value = upstream.headers.get(name);
        if (value && !(upstream.status === 416 && name === "Content-Length")) headers.set(name, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    const wantedEnd = Math.min(range.end === null ? total - 1 : range.end, total - 1);
    const end = Math.min(wantedEnd, range.start + MAX_PIECES * PIECE_BYTES - 1);
    const length = end - range.start + 1;
    headers.set("Content-Range", `bytes ${range.start}-${end}/${total}`);
    headers.set("Content-Length", String(length));

    // FixedLengthStream sends Content-Length; pipeTo moves bytes natively,
    // so streaming costs almost no Worker CPU time.
    const { readable, writable } = new FixedLengthStream(length);
    const pump = (async () => {
      try {
        await upstream.body.pipeTo(writable, { preventClose: true });
        let position = Math.min(firstEnd, end) + 1;
        let target = first.target;
        while (position <= end) {
          const pieceEnd = Math.min(position + PIECE_BYTES - 1, end);
          const piece = await fetchPiece(target, "GET", position, pieceEnd);
          target = piece.target;
          const pieceRange = piece.response.headers.get("Content-Range") || "";
          if (piece.response.status !== 206 || !pieceRange.startsWith(`bytes ${position}-`)) {
            piece.response.body?.cancel();
            throw new Error("piece-" + piece.response.status);
          }
          await piece.response.body.pipeTo(writable, { preventClose: true });
          position = pieceEnd + 1;
        }
        await writable.close();
      } catch (error) {
        // The client sees a short response and requests the rest itself.
        await writable.abort(error).catch(() => {});
      }
    })();
    ctx.waitUntil(pump);

    return new Response(readable, { status: 206, headers });
  },
};
