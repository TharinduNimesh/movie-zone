import express from "express";
import { Readable } from "node:stream";
import { extractPStream } from "../providers/pstream.js";
import { extractM3u8FromEmbed } from "../providers/embedExtractor.js";
import { getTorrentioMagnets, getEztvMagnets } from "../providers/magnets.js";

const app = express();
const PORT = Number(process.env.PORT || 3001);

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [350, 900];

const extractedCache = new Map();

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range, Authorization");
  res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

function getPublicBaseUrl(req) {
  if (process.env.PUBLIC_BACKEND_URL) {
    return process.env.PUBLIC_BACKEND_URL.replace(/\/+$/, "");
  }
  const proto = (req.headers["x-forwarded-proto"] || req.protocol || "http")
    .toString()
    .split(",")[0]
    .trim();
  const host = (req.headers["x-forwarded-host"] || req.headers.host || `localhost:${PORT}`)
    .toString()
    .split(",")[0]
    .trim();
  return `${proto}://${host}`;
}

function getSelfProxyEndpoint(req) {
  return `${getPublicBaseUrl(req)}/api/hls-proxy`;
}

function getHlsProxyEndpoint(req) {
  if (process.env.HLS_PROXY_URL) {
    return process.env.HLS_PROXY_URL.replace(/\/+$/, "");
  }
  return `${getPublicBaseUrl(req)}/api/hls-proxy`;
}

function buildHlsProxyUrl(proxyEndpoint, targetUrl, referer, origin, extraHeaders) {
  const qs = new URLSearchParams({ url: targetUrl });
  const merged = { ...(extraHeaders || {}) };
  if (referer && !merged.Referer && !merged.referer) merged.Referer = referer;
  if (origin && !merged.Origin && !merged.origin) merged.Origin = origin;
  if (Object.keys(merged).length > 0) {
    qs.set("h", Buffer.from(JSON.stringify(merged), "utf8").toString("base64url"));
  }
  return `${proxyEndpoint}?${qs.toString()}`;
}

function rewriteM3u8Playlist(proxyBase, body, upstreamBaseUrl, extraHeaders) {
  const resolveAndProxy = (raw) => {
    try {
      const resolved = new URL(raw.trim(), upstreamBaseUrl).toString();
      return buildHlsProxyUrl(proxyBase, resolved, undefined, undefined, extraHeaders);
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

async function isStreamReachable(targetUrl, extraHeaders) {
  try {
    const isPlaylist = /\.m3u8(\?|$)/i.test(targetUrl);
    const baseHeaders = { ...(extraHeaders || {}) };
    const hdrs = isPlaylist ? baseHeaders : { ...baseHeaders, Range: "bytes=0-1" };

    let r = await fetch(targetUrl, {
      headers: hdrs,
      signal: AbortSignal.timeout(4000),
    });
    if (r.body) await r.body.cancel().catch(() => {});
    if (r.status === 200 || r.status === 206) return true;

    if (r.status === 428) {
      const minimal = {};
      if (!isPlaylist) minimal.Range = "bytes=0-1";
      if (baseHeaders.Cookie) minimal.Cookie = baseHeaders.Cookie;
      r = await fetch(targetUrl, {
        headers: minimal,
        signal: AbortSignal.timeout(4000),
      });
      if (r.body) await r.body.cancel().catch(() => {});
      return r.status === 200 || r.status === 206;
    }

    if (r.status === 403 && !hdrs["User-Agent"] && !hdrs["user-agent"]) {
      r = await fetch(targetUrl, {
        headers: { "User-Agent": DEFAULT_UA, Accept: "*/*", ...hdrs },
        signal: AbortSignal.timeout(4000),
      });
      if (r.body) await r.body.cancel().catch(() => {});
      return r.status === 200 || r.status === 206;
    }

    if (!isPlaylist && (r.status === 400 || r.status === 405 || r.status === 416 || r.status === 501)) {
      r = await fetch(targetUrl, {
        headers: baseHeaders,
        signal: AbortSignal.timeout(4000),
      });
      if (r.body) await r.body.cancel().catch(() => {});
      return r.status === 200 || r.status === 206;
    }

    return false;
  } catch {
    return false;
  }
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/hls-proxy", async (req, res) => {
  let clientAborted = false;
  let activeController = null;
  res.on("close", () => {
    if (!res.writableEnded) {
      clientAborted = true;
      activeController?.abort();
    }
  });

  try {
    const targetUrl = String(req.query.url || "");
    const referer = String(req.query.referer || "");
    const origin = String(req.query.origin || "");
    const rawH = String(req.query.h || "");

    if (!/^https?:\/\//i.test(targetUrl)) {
      res.status(400).send("Invalid url");
      return;
    }

    let extraHeaders = {};
    if (rawH) {
      try {
        const parsedH = JSON.parse(Buffer.from(rawH, "base64url").toString("utf8"));
        if (parsedH && typeof parsedH === "object") extraHeaders = parsedH;
      } catch {
        // Ignore malformed header payload
      }
    }
    if (referer && !extraHeaders.Referer && !extraHeaders.referer) {
      extraHeaders.Referer = referer;
    }
    if (origin && !extraHeaders.Origin && !extraHeaders.origin) {
      extraHeaders.Origin = origin;
    }

    const headers = { ...extraHeaders };
    if (req.headers.range) headers.Range = String(req.headers.range);

    let upstream = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (clientAborted) return;
      const controller = new AbortController();
      activeController = controller;
      const connectTimer = setTimeout(() => controller.abort(), 20000);

      try {
        let resp = await fetch(targetUrl, { headers, signal: controller.signal });
        if (resp.status === 403 && !headers["User-Agent"] && !headers["user-agent"]) {
          if (resp.body) await resp.body.cancel().catch(() => {});
          resp = await fetch(targetUrl, {
            headers: { "User-Agent": DEFAULT_UA, Accept: "*/*", ...headers },
            signal: controller.signal,
          });
        } else if (resp.status === 428) {
          if (resp.body) await resp.body.cancel().catch(() => {});
          const minimal = {};
          if (headers.Range) minimal.Range = headers.Range;
          if (headers.Cookie) minimal.Cookie = headers.Cookie;
          resp = await fetch(targetUrl, { headers: minimal, signal: controller.signal });
        }

        if (RETRYABLE_STATUSES.has(resp.status) && attempt < 2 && !clientAborted) {
          if (resp.body) await resp.body.cancel().catch(() => {});
        } else {
          upstream = resp;
          break;
        }
      } catch {
        if (clientAborted) return;
      } finally {
        clearTimeout(connectTimer);
        if (activeController === controller) activeController = null;
      }

      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
        if (clientAborted) return;
      }
    }

    if (clientAborted) return;
    if (!upstream) {
      if (!res.headersSent) res.status(502).send("Proxy error");
      return;
    }
    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status).send(`Upstream error ${upstream.status}`);
      return;
    }

    const contentType = upstream.headers.get("content-type") || "";
    const isPlaylist = /mpegurl/i.test(contentType) || /\.m3u8(\?|$)/i.test(targetUrl);

    if (isPlaylist) {
      const text = await upstream.text();
      // Keep segments on THIS server: if a playlist is proxied here it is
      // IP-locked, and its segments are locked to this server's IP too.
      const proxyBase = getSelfProxyEndpoint(req);
      const rewritten = text.trimStart().startsWith("#EXTM3U")
        ? rewriteM3u8Playlist(proxyBase, text, upstream.url || targetUrl, extraHeaders)
        : text;
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.send(rewritten);
      return;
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
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.send(vttText);
      return;
    }

    res.status(upstream.status);
    for (const h of ["content-type", "content-length", "content-range", "accept-ranges"]) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h, v);
    }

    if (upstream.body) {
      const stream = Readable.fromWeb(upstream.body);
      stream.on("error", () => {
        if (!res.headersSent) res.statusCode = 502;
        if (!res.destroyed) res.destroy();
      });
      res.on("error", () => stream.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    } else {
      res.end();
    }
  } catch {
    if (!res.headersSent) res.status(502).send("Proxy error");
  }
});

app.get("/api/media/:type/:id", async (req, res) => {
  try {
    const type = req.params.type;
    const mediaId = String(req.params.id || "").trim();
    if ((type !== "movie" && type !== "tv") || !/^\d+$/.test(mediaId)) {
      res.status(400).json({ sources: [], subtitles: [], error: "Invalid media route" });
      return;
    }

    const season = req.query.season ? Number(req.query.season) : undefined;
    const episode = req.query.episode ? Number(req.query.episode) : undefined;
    const title = String(req.query.title || "").trim();
    const year = String(req.query.year || "").trim();

    const cacheKey = `${type}:${mediaId}:${season ?? 0}:${episode ?? 0}`;
    const cached = extractedCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json({ sources: cached.sources, subtitles: cached.subtitles });
      return;
    }

    const proxyBase = getHlsProxyEndpoint(req);
    const selfProxyBase = getSelfProxyEndpoint(req);
    const sources = [];
    const subtitles = [];
    const seenSubs = new Set();

    const pstreamTask = title
      ? extractPStream({
          tmdbId: mediaId,
          title,
          releaseYear: year || undefined,
          type,
          season: season || 1,
          episode: episode || 1,
        }).catch(() => null)
      : Promise.resolve(null);

    const embedUrl =
      type === "tv" && season && episode
        ? `https://vidlink.pro/tv/${mediaId}/${season}/${episode}`
        : `https://vidlink.pro/movie/${mediaId}`;

    const embedTask = extractM3u8FromEmbed(embedUrl).catch(() => null);

    const [pstreamRes, embedRes] = await Promise.all([pstreamTask, embedTask]);

    if (pstreamRes?.sources?.length) {
      // IP-locked streams return "WRONG HASH" from any other IP (incl. the
      // Cloudflare Worker), so they must be proxied by this server.
      const pstreamProxyBase = pstreamRes.ipLocked ? selfProxyBase : proxyBase;
      pstreamRes.sources.forEach((item, idx) => {
        sources.push({
          id: `pstream-${pstreamRes.sourceId}-${idx + 1}`,
          provider: "direct-1",
          label: `Direct 1 (${item.quality})`,
          url: buildHlsProxyUrl(pstreamProxyBase, item.url, undefined, undefined, item.headers),
          format: item.type,
          quality: item.quality,
        });
      });
      pstreamRes.subtitles.forEach((sub) => {
        if (!sub.url || seenSubs.has(sub.label)) return;
        seenSubs.add(sub.label);
        subtitles.push({
          lang: sub.lang,
          label: sub.label,
          url: buildHlsProxyUrl(pstreamProxyBase, sub.url),
        });
      });
    }

    if (embedRes?.url) {
      const extractedList =
        Array.isArray(embedRes.sources) && embedRes.sources.length > 0
          ? embedRes.sources
          : [embedRes];
      const primary = extractedList[0];
      const primaryHeaders = { ...(primary.headers || {}) };
      if (primary.referer && !primaryHeaders.Referer && !primaryHeaders.referer) {
        primaryHeaders.Referer = primary.referer;
      }
      if (primary.origin && !primaryHeaders.Origin && !primaryHeaders.origin) {
        primaryHeaders.Origin = primary.origin;
      }

      if (await isStreamReachable(primary.url, primaryHeaders)) {
        extractedList.forEach((item, idx) => {
          const format =
            item.type === "mp4" || /\.mp4(\?|$)/i.test(item.url) ? "mp4" : "hls";
          const quality = item.quality || "Auto";
          sources.push({
            id: `embed-vidlink-${idx + 1}`,
            provider: "direct-2",
            label: `Direct 2 (${quality})`,
            url: buildHlsProxyUrl(proxyBase, item.url, item.referer, item.origin, item.headers),
            format,
            quality,
          });
        });

        embedRes.subtitles.forEach((sub, idx) => {
          const lbl = sub.label || `Subtitle ${idx + 1}`;
          if (!sub.url || seenSubs.has(lbl)) return;
          seenSubs.add(lbl);
          subtitles.push({
            lang: sub.lang || `sub-${idx + 1}`,
            label: lbl,
            url: buildHlsProxyUrl(proxyBase, sub.url, embedRes.referer, embedRes.origin),
          });
        });
      }
    }

    if (sources.length > 0) {
      if (extractedCache.size >= 50) {
        const oldest = extractedCache.keys().next().value;
        if (oldest !== undefined) extractedCache.delete(oldest);
      }
      extractedCache.set(cacheKey, {
        sources,
        subtitles,
        expiresAt: Date.now() + 5 * 60 * 1000,
      });
    }

    res.json({ sources, subtitles });
  } catch {
    res.json({ sources: [], subtitles: [] });
  }
});

app.get("/api/magnets", async (req, res) => {
  try {
    const imdbId = String(req.query.imdbId || "").trim();
    const type = req.query.type === "tv" ? "tv" : "movie";
    const season = Number(req.query.season || 1) || 1;
    const episode = Number(req.query.episode || 1) || 1;

    if (!/^tt\d{5,10}$/i.test(imdbId)) {
      res.status(400).json({ magnets: [], error: "Valid imdbId (tt...) is required" });
      return;
    }

    let magnets = await getTorrentioMagnets({ imdbId, type, season, episode }).catch(() => []);
    if (magnets.length === 0 && type === "tv") {
      magnets = await getEztvMagnets(imdbId, season, episode).catch(() => []);
    }
    res.json({ magnets });
  } catch {
    res.json({ magnets: [] });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[movie-zone backend] listening on http://0.0.0.0:${PORT}`);
});
