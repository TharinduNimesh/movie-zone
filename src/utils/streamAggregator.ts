export interface DirectStreamSource {
  id: string;
  provider: string;
  label: string;
  url: string;
  type: "hls" | "mp4";
  quality: string;
  headers?: Record<string, string>;
}

export interface SubtitleTrack {
  lang: string;
  label: string;
  url: string;
}

export interface AggregatedStreams {
  sources: DirectStreamSource[];
  subtitles: SubtitleTrack[];
}

export interface StreamLookupParams {
  tmdbId: string | number;
  imdbId?: string | null;
  title?: string;
  year?: number | string;
  type: "movie" | "tv";
  season?: number;
  episode?: number;
}

const STREAM_CACHE_TTL_MS = 5 * 60 * 1000;
const streamCache = new Map<
  string,
  { value: AggregatedStreams; expiresAt: number }
>();
const inFlightStreams = new Map<string, Promise<AggregatedStreams>>();

function buildCacheKey(params: StreamLookupParams): string {
  return `${params.type}:${params.tmdbId}:${params.season ?? 0}:${params.episode ?? 0}`;
}

export function getCachedDirectStreams(
  params: StreamLookupParams
): AggregatedStreams | null {
  const key = buildCacheKey(params);
  const cached = streamCache.get(key);
  if (cached && cached.expiresAt > Date.now() && cached.value.sources.length > 0) {
    return cached.value;
  }
  return null;
}

export function isDirectStreamUrl(url: string): boolean {
  const trimmed = url.trim();
  return /\.m3u8(\?.*)?$/i.test(trimmed) || /\.mp4(\?.*)?$/i.test(trimmed);
}

/**
 * Queries the /api/streams backend aggregator with bounded caching and
 * in-flight deduplication. Returns empty arrays gracefully if no upstream
 * direct providers are configured or available.
 */
export async function fetchDirectStreams(
  params: StreamLookupParams,
  signal?: AbortSignal
): Promise<AggregatedStreams> {
  const key = buildCacheKey(params);
  const now = Date.now();
  const cached = streamCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const existing = inFlightStreams.get(key);
  if (existing) return existing;

  const qs = new URLSearchParams();
  if (params.imdbId) qs.set("imdbId", params.imdbId);
  if (params.title) qs.set("title", params.title);
  if (params.year) qs.set("year", String(params.year));
  if (params.type === "tv" && params.season) qs.set("season", String(params.season));
  if (params.type === "tv" && params.episode) qs.set("episode", String(params.episode));
  const queryStr = qs.toString();

  const promise = (async (): Promise<AggregatedStreams> => {
    try {
      const backendBase = (
        import.meta.env.VITE_BACKEND_URL || ""
      ).replace(/\/+$/, "");
      const endpoint = `${backendBase}/api/media/${params.type}/${encodeURIComponent(
        String(params.tmdbId)
      )}${queryStr ? `?${queryStr}` : ""}`;
      const res = await fetch(endpoint, {
        signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return { sources: [], subtitles: [] };
      const text = await res.text();
      if (!text.trim().startsWith("{")) return { sources: [], subtitles: [] };
      const data = JSON.parse(text) as {
        sources?: Array<Partial<DirectStreamSource> & { format?: "hls" | "mp4" }>;
        subtitles?: SubtitleTrack[];
      };
      const resolveUrl = (rawUrl: string) =>
        backendBase && rawUrl.startsWith("/") ? `${backendBase}${rawUrl}` : rawUrl;
      const result: AggregatedStreams = {
        sources: Array.isArray(data.sources)
          ? data.sources
              .filter((s): s is Partial<DirectStreamSource> & { url: string; format?: "hls" | "mp4" } =>
                Boolean(s?.url)
              )
              .map((s, idx) => ({
                id: s.id || `media-${idx + 1}`,
                provider: s.provider || "CDN",
                label: s.label || `Stream ${idx + 1}`,
                url: resolveUrl(s.url),
                type: s.format || s.type || (s.url.includes(".mp4") ? "mp4" : "hls"),
                quality: s.quality || "Auto",
              }))
          : [],
        subtitles: Array.isArray(data.subtitles)
          ? data.subtitles.map((sub) => ({
              ...sub,
              url: resolveUrl(sub.url),
            }))
          : [],
      };

      if (streamCache.size >= 40) {
        const oldest = streamCache.keys().next().value;
        if (oldest !== undefined) streamCache.delete(oldest);
      }
      streamCache.set(key, {
        value: result,
        expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
      });
      return result;
    } catch {
      return { sources: [], subtitles: [] };
    } finally {
      inFlightStreams.delete(key);
    }
  })();

  inFlightStreams.set(key, promise);
  return promise;
}
