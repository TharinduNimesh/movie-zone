export interface NormalizedStreamSource {
  id: string;
  provider: string;
  label: string;
  url: string;
  type: "hls" | "mp4";
  quality: string;
  headers?: Record<string, string>;
}

export interface NormalizedSubtitleTrack {
  lang: string;
  label: string;
  url: string;
}

export interface AggregatedStreamResponse {
  sources: NormalizedStreamSource[];
  subtitles: NormalizedSubtitleTrack[];
}

export interface StreamQuery {
  tmdbId: string;
  imdbId?: string;
  type: "movie" | "tv";
  season?: number;
  episode?: number;
}

export interface StreamEnv {
  STREAM_API_URLS?: string;
  STREAM_API_KEY?: string;
}

const QUALITY_RANK: Record<string, number> = {
  "4k": 5,
  "2160p": 5,
  "1080p": 4,
  "720p": 3,
  "480p": 2,
  auto: 1,
};

function getQualityScore(quality: string): number {
  const q = quality.toLowerCase();
  for (const [key, rank] of Object.entries(QUALITY_RANK)) {
    if (q.includes(key)) return rank;
  }
  return 0;
}

function inferStreamType(url: string, explicitType?: string): "hls" | "mp4" {
  if (explicitType === "mp4" || /\.mp4(\?.*)?$/i.test(url)) return "mp4";
  return "hls";
}

interface RawUpstreamSource {
  id?: string;
  provider?: string;
  label?: string;
  name?: string;
  url?: string;
  file?: string;
  type?: string;
  quality?: string;
  headers?: Record<string, string>;
}

interface RawUpstreamSubtitle {
  lang?: string;
  language?: string;
  label?: string;
  url?: string;
  file?: string;
}

async function queryConfiguredEndpoint(
  baseUrl: string,
  providerIndex: number,
  query: StreamQuery,
  apiKey?: string
): Promise<AggregatedStreamResponse> {
  const target = new URL(baseUrl);
  target.searchParams.set("tmdbId", query.tmdbId);
  target.searchParams.set("type", query.type);
  if (query.imdbId) target.searchParams.set("imdbId", query.imdbId);
  if (query.type === "tv" && query.season) {
    target.searchParams.set("season", String(query.season));
  }
  if (query.type === "tv" && query.episode) {
    target.searchParams.set("episode", String(query.episode));
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "MovieZone-StreamAggregator/1.0",
  };
  if (apiKey) {
    headers["X-API-Key"] = apiKey;
  }

  const res = await fetch(target.toString(), {
    signal: AbortSignal.timeout(5000),
    headers,
  });
  if (!res.ok) return { sources: [], subtitles: [] };

  const json = (await res.json()) as {
    sources?: RawUpstreamSource[];
    subtitles?: RawUpstreamSubtitle[];
    tracks?: RawUpstreamSubtitle[];
  };

  const defaultProvider = target.hostname.replace(/^www\./, "");
  const sources: NormalizedStreamSource[] = (json.sources || [])
    .filter((s) => {
      const url = s.url || s.file || "";
      return url.startsWith("https://") || url.startsWith("http://");
    })
    .map((s, idx) => {
      const url = (s.url || s.file || "").trim();
      const quality = s.quality || "Auto";
      const provider = s.provider || defaultProvider;
      return {
        id: s.id || `source-${providerIndex}-${idx + 1}`,
        provider,
        label: s.label || s.name || `${provider} ${quality}`,
        url,
        type: inferStreamType(url, s.type),
        quality,
        ...(s.headers && Object.keys(s.headers).length > 0
          ? { headers: s.headers }
          : {}),
      };
    });

  const rawSubs = json.subtitles || json.tracks || [];
  const subtitles: NormalizedSubtitleTrack[] = rawSubs
    .filter((t) => {
      const url = t.url || t.file || "";
      return url.startsWith("https://") || url.startsWith("http://");
    })
    .map((t) => ({
      lang: (t.lang || t.language || "en").slice(0, 8),
      label: t.label || t.lang || t.language || "English",
      url: (t.url || t.file || "").trim(),
    }));

  return { sources, subtitles };
}

/**
 * Modular multi-tier stream aggregator.
 * Fans out across configured upstream stream APIs (via STREAM_API_URLS),
 * normalizes and deduplicates direct HLS/MP4 sources and subtitle tracks.
 */
export async function aggregateStreams(
  query: StreamQuery,
  env: StreamEnv
): Promise<AggregatedStreamResponse> {
  const configuredUrls = (env.STREAM_API_URLS || "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => u.startsWith("https://") || u.startsWith("http://"));

  if (configuredUrls.length === 0) {
    return { sources: [], subtitles: [] };
  }

  const settled = await Promise.allSettled(
    configuredUrls.map((url, idx) =>
      queryConfiguredEndpoint(url, idx + 1, query, env.STREAM_API_KEY)
    )
  );

  const seenUrls = new Set<string>();
  const seenSubs = new Set<string>();
  const sources: NormalizedStreamSource[] = [];
  const subtitles: NormalizedSubtitleTrack[] = [];

  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const src of result.value.sources) {
      if (seenUrls.has(src.url)) continue;
      seenUrls.add(src.url);
      sources.push(src);
    }
    for (const sub of result.value.subtitles) {
      const subKey = `${sub.lang}:${sub.url}`;
      if (seenSubs.has(subKey)) continue;
      seenSubs.add(subKey);
      subtitles.push(sub);
    }
  }

  sources.sort((a, b) => getQualityScore(b.quality) - getQualityScore(a.quality));
  return { sources, subtitles };
}
