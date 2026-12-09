// Cloudflare Worker: Zero-bandwidth-cost HLS & Subtitle Proxy for Movie-Zone
// Deploy via Cloudflare Dashboard (paste into Worker editor) or `wrangler deploy`.
// Then set HLS_PROXY_URL=https://<your-worker>.workers.dev in Render Environment Variables.

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [350, 900];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range, Authorization",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

function decodeBase64UrlJson(raw) {
  try {
    const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((raw.length + 3) % 4);
    const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function encodeBase64UrlJson(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function buildProxyUrl(workerOrigin, targetUrl, extraHeaders) {
  const qs = new URLSearchParams({ url: targetUrl });
  if (extraHeaders && Object.keys(extraHeaders).length > 0) {
    qs.set("h", encodeBase64UrlJson(extraHeaders));
  }
  return `${workerOrigin}/?${qs.toString()}`;
}

function rewriteM3u8Playlist(workerOrigin, body, upstreamBaseUrl, extraHeaders) {
  const resolveAndProxy = (raw) => {
    try {
      const resolved = new URL(raw.trim(), upstreamBaseUrl).toString();
      return buildProxyUrl(workerOrigin, resolved, extraHeaders);
    } catch {
      return raw;
    }
  };

  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_, uri) => `URI="${resolveAndProxy(uri)}"`);
      }
      return resolveAndProxy(trimmed);
    })
    .join("\n");
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      });
    }

    const targetUrl = reqUrl.searchParams.get("url") || "";
    const referer = reqUrl.searchParams.get("referer") || "";
    const origin = reqUrl.searchParams.get("origin") || "";
    const rawH = reqUrl.searchParams.get("h") || "";

    if (!/^https?:\/\//i.test(targetUrl)) {
      return new Response("Invalid url", { status: 400, headers: CORS_HEADERS });
    }

    const extraHeaders = rawH ? decodeBase64UrlJson(rawH) : {};
    if (referer && !extraHeaders.Referer && !extraHeaders.referer) {
      extraHeaders.Referer = referer;
    }
    if (origin && !extraHeaders.Origin && !extraHeaders.origin) {
      extraHeaders.Origin = origin;
    }

    const fetchHeaders = new Headers();
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined && v !== null) fetchHeaders.set(k, String(v));
    }
    const range = request.headers.get("range");
    if (range) fetchHeaders.set("Range", range);

    let upstream = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        let resp = await fetch(targetUrl, {
          headers: fetchHeaders,
          redirect: "follow",
        });

        if (resp.status === 403 && !fetchHeaders.has("User-Agent")) {
          const retryHeaders = new Headers(fetchHeaders);
          retryHeaders.set("User-Agent", DEFAULT_UA);
          retryHeaders.set("Accept", "*/*");
          resp = await fetch(targetUrl, { headers: retryHeaders, redirect: "follow" });
        } else if (resp.status === 428) {
          const minimal = new Headers();
          if (range) minimal.set("Range", range);
          if (fetchHeaders.has("Cookie")) minimal.set("Cookie", fetchHeaders.get("Cookie"));
          resp = await fetch(targetUrl, { headers: minimal, redirect: "follow" });
        }

        if (RETRYABLE_STATUSES.has(resp.status) && attempt < 2) {
          await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
          continue;
        }
        upstream = resp;
        break;
      } catch {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
        }
      }
    }

    if (!upstream) {
      return new Response("Proxy error", { status: 502, headers: CORS_HEADERS });
    }
    if (!upstream.ok && upstream.status !== 206) {
      return new Response(`Upstream error ${upstream.status}`, {
        status: upstream.status,
        headers: CORS_HEADERS,
      });
    }

    const contentType = upstream.headers.get("content-type") || "";
    const isPlaylist = /mpegurl/i.test(contentType) || /\.m3u8(\?|$)/i.test(targetUrl);

    if (isPlaylist) {
      const text = await upstream.text();
      const rewritten = text.trimStart().startsWith("#EXTM3U")
        ? rewriteM3u8Playlist(reqUrl.origin, text, upstream.url || targetUrl, extraHeaders)
        : text;
      return new Response(rewritten, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const isSrt = /\.srt(\?|$)/i.test(targetUrl) || /subrip/i.test(contentType);
    if (isSrt) {
      const srtText = await upstream.text();
      const vttText =
        "WEBVTT\n\n" +
        srtText
          .replace(/^\uFEFF/, "")
          .replace(/\r\n/g, "\n")
          .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
      return new Response(vttText, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "text/vtt; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    const outHeaders = new Headers(CORS_HEADERS);
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = upstream.headers.get(h);
      if (v) outHeaders.set(h, v);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  },
};
