// providers/pstream.js
import {
  makeProviders,
  makeStandardFetcher,
  targets,
} from "@mzazimhenga/providers";

const langDisplay =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "language" })
    : null;

function formatLanguageLabel(codeOrName) {
  const raw = String(codeOrName || "").trim();
  if (!raw) return "Subtitle";
  if (raw.length <= 3 && langDisplay) {
    try {
      return langDisplay.of(raw) || raw;
    } catch {
      return raw;
    }
  }
  return raw;
}

const fetchWithTimeout = (url, opts = {}) => {
  const timeoutSignal = AbortSignal.timeout(12000);
  const signal = opts.signal
    ? AbortSignal.any([opts.signal, timeoutSignal])
    : timeoutSignal;
  return fetch(url, { ...opts, signal });
};

const providersInstance = makeProviders({
  fetcher: makeStandardFetcher(fetchWithTimeout),
  target: targets.ANY,
  consistentIpForRequests: true,
});

export function listActiveProviders() {
  return providersInstance.listSources().map((s) => ({
    id: s.id,
    name: s.name,
    rank: s.rank,
  }));
}

export async function extractPStream({
  tmdbId,
  imdbId,
  title,
  releaseYear,
  type = "movie",
  season = 1,
  episode = 1,
}) {
  if (!title || !tmdbId) return null;

  const yearNum = Number(releaseYear) || new Date().getFullYear();

  const media =
    type === "tv"
      ? {
          type: "show",
          title: String(title),
          releaseYear: yearNum,
          tmdbId: String(tmdbId),
          ...(imdbId ? { imdbId: String(imdbId) } : {}),
          season: { number: Number(season || 1), tmdbId: "" },
          episode: { number: Number(episode || 1), tmdbId: "" },
        }
      : {
          type: "movie",
          title: String(title),
          releaseYear: yearNum,
          tmdbId: String(tmdbId),
          ...(imdbId ? { imdbId: String(imdbId) } : {}),
        };

  const out = await providersInstance.runAll({ media });
  const stream = out?.stream;
  if (!stream) return null;

  const sources = [];

  if (typeof stream.playlist === "string" && stream.playlist) {
    const pHeaders =
      stream.playlistHeaders && typeof stream.playlistHeaders === "object"
        ? stream.playlistHeaders
        : stream.headers && typeof stream.headers === "object"
        ? stream.headers
        : {};
    sources.push({
      url: stream.playlist,
      type: "hls",
      quality: "Auto",
      provider: out.sourceId || "PStream",
      headers: pHeaders,
    });
  }

  if (stream.qualities && typeof stream.qualities === "object") {
    const entries = Object.entries(stream.qualities)
      .filter(([, q]) => q && typeof q.url === "string" && q.url)
      .map(([resKey, q]) => ({
        resNum: parseInt(resKey, 10) || 0,
        quality: /^\d+$/.test(resKey) ? `${resKey}p` : resKey,
        type: q.type === "hls" || /\.m3u8(\?|$)/i.test(q.url) ? "hls" : "mp4",
        url: q.url,
        headers:
          q.headers && typeof q.headers === "object"
            ? q.headers
            : stream.headers && typeof stream.headers === "object"
            ? stream.headers
            : {},
      }))
      .sort((a, b) => b.resNum - a.resNum);

    for (const entry of entries) {
      sources.push({
        url: entry.url,
        type: entry.type,
        quality: entry.quality,
        provider: out.sourceId || "PStream",
        headers: entry.headers,
      });
    }
  }

  if (sources.length === 0) return null;

  const subtitles = Array.isArray(stream.captions)
    ? stream.captions
        .filter((c) => c && typeof c.url === "string" && c.url)
        .map((c) => {
          const langCode = String(c.language || c.lang || "en").slice(0, 12);
          return {
            url: c.url,
            lang: langCode,
            label: formatLanguageLabel(c.language || c.label || langCode),
          };
        })
    : [];

  return {
    sourceId: out.sourceId || "pstream",
    // IP-locked streams (e.g. LookMovie) only play from the same IP that
    // extracted them, so they must be proxied by this server, not a CDN worker.
    ipLocked: Array.isArray(stream.flags) && stream.flags.includes("ip-locked"),
    sources,
    subtitles,
  };
}
