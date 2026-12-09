// providers/embedExtractor.js
import { chromium } from "playwright";

const DEAD_STREAM_HOSTS = /(^|\.)fzmovies\.cms$/i;

function isKnownDeadStreamUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname;
    return DEAD_STREAM_HOSTS.test(host);
  } catch {
    return true;
  }
}

export async function extractM3u8FromEmbed(embedUrl) {
  const browser = await chromium.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-blink-features=AutomationControlled",
    ],
  });

  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    viewport: { width: 1280, height: 720 },
  });

  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
  });

  const page = await context.newPage();

  // Popups / new ad tabs block karanna
  context.on("page", (popup) => popup.close().catch(() => {}));

  let foundStream = null;
  let extraSources = [];
  const subtitles = [];

  // Images/CSS/Fonts block kalama page eka godak ikmanata load wenawa
  await page.route("**/*", (route) => {
    const type = route.request().resourceType();
    if (["image", "stylesheet", "font"].includes(type)) {
      return route.abort();
    }
    return route.continue();
  });

  // Network traffic listen karala direct streams (.m3u8 / .mp4) saha subtitles allaganna
  page.on("response", async (resp) => {
    const status = resp.status();
    if (status < 200 || status >= 400) return;

    const req = resp.request();
    const url = resp.url();
    const headers = req.headers();
    const resType = req.resourceType();
    const contentType = (resp.headers()["content-type"] || "").toLowerCase();

    // 1. Capture VidLink /api/b/ JSON manifest directly (avoids 428 proxy wrapper)
    if (!foundStream && url.includes("/api/b/") && contentType.includes("json")) {
      try {
        const data = await resp.json();
        const stream = data?.stream;
        if (stream) {
          const parsedSources = [];

          if (typeof stream.playlist === "string" && stream.playlist) {
            const pHeaders =
              stream.playlistHeaders && typeof stream.playlistHeaders === "object"
                ? stream.playlistHeaders
                : stream.headers && typeof stream.headers === "object"
                ? stream.headers
                : {};
            parsedSources.push({
              url: stream.playlist,
              type: "hls",
              quality:
                Array.isArray(stream.playbackMetadata?.resolutions) &&
                stream.playbackMetadata.resolutions[0]
                  ? `${stream.playbackMetadata.resolutions[0]}p`
                  : "Auto",
              referer: pHeaders.Referer || pHeaders.referer || "",
              origin: pHeaders.Origin || pHeaders.origin || "",
              headers: pHeaders,
            });
          }

          if (stream.qualities && typeof stream.qualities === "object") {
            const entries = Object.entries(stream.qualities)
              .filter(([, q]) => q && typeof q.url === "string" && q.url)
              .map(([resKey, q]) => ({
                resNum: parseInt(resKey, 10) || 0,
                quality: /^\d+$/.test(resKey) ? `${resKey}p` : resKey,
                codec: String(q.codecName || "").toLowerCase(),
                type: q.type === "hls" || /\.m3u8(\?|$)/i.test(q.url) ? "hls" : "mp4",
                url: q.url,
                headers: q.headers && typeof q.headers === "object" ? q.headers : {},
              }))
              // Prefer browser-compatible H.264 first, highest resolution first
              .sort((a, b) => {
                const aH264 = a.codec === "h264" || a.codec === "avc" ? 1 : 0;
                const bH264 = b.codec === "h264" || b.codec === "avc" ? 1 : 0;
                if (aH264 !== bH264) return bH264 - aH264;
                return b.resNum - a.resNum;
              });

            for (const entry of entries) {
              parsedSources.push({
                url: entry.url,
                type: entry.type,
                quality: entry.quality,
                referer: entry.headers?.Referer || entry.headers?.referer || "",
                origin: entry.headers?.Origin || entry.headers?.origin || "",
                headers: entry.headers || {},
              });
            }
          }

          if (Array.isArray(stream.captions)) {
            for (const cap of stream.captions) {
              if (!cap?.url) continue;
              subtitles.push({
                url: cap.url,
                label: cap.language || cap.label || "Subtitle",
                lang: String(cap.language || cap.lang || "en").slice(0, 12),
              });
            }
          }

          const validSources = parsedSources.filter(
            (s) => s?.url && !isKnownDeadStreamUrl(s.url)
          );

          if (validSources.length > 0) {
            foundStream = validSources[0];
            extraSources = validSources;
            return;
          }
        }
      } catch {
        // Ignore non-JSON or parse errors
      }
    }

    // 2. Generic .m3u8 / .mp4 capture for any embed provider
    const isHls =
      url.includes(".m3u8") ||
      url.includes("master.txt") ||
      contentType.includes("mpegurl");
    const isMp4 =
      /\.mp4(\?|$)/i.test(url) ||
      (resType === "media" && !url.startsWith("blob:"));

    if (!foundStream && (isHls || isMp4) && !isKnownDeadStreamUrl(url)) {
      foundStream = {
        url,
        type: isHls ? "hls" : "mp4",
        quality: "Auto",
        referer: headers["referer"] || embedUrl,
        origin: headers["origin"] || "",
      };
      extraSources = [foundStream];
    }

    if (/\.(vtt|srt)(\?|$)/i.test(url)) {
      subtitles.push({ url });
    }
  });

  try {
    await page.goto(embedUrl, {
      waitUntil: "networkidle",
      timeout: 15000,
    }).catch(() => {});

    // Samahara players play button eka click karama thamai stream eka load karanne
    if (!foundStream) {
      await page.mouse.click(640, 360).catch(() => {});
    }

    // Max 10 seconds balan inna stream eka enakan
    const start = Date.now();
    while (!foundStream && Date.now() - start < 10000) {
      await new Promise((r) => setTimeout(r, 300));
    }
  } finally {
    await browser.close();
  }

  return foundStream
    ? { ...foundStream, sources: extraSources, subtitles }
    : null;
}
