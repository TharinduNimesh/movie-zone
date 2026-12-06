export interface MediaLookupInput {
  mediaId: string;
  type: "movie" | "tv";
  season?: number;
  episode?: number;
}

export interface AuthorizedMediaSource {
  id: string;
  label: string;
  url: string;
  format: "hls" | "mp4";
  quality: string;
}

export interface MediaSubtitleTrack {
  lang: string;
  label: string;
  url: string;
}

export interface MediaSourceResponse {
  sources: AuthorizedMediaSource[];
  subtitles: MediaSubtitleTrack[];
}

export interface MediaAdapterEnv {
  MEDIA_R2_BASE_URL?: string;
  CF_STREAM_CUSTOMER_CODE?: string;
  CF_STREAM_CATALOG_URL?: string;
  JELLYFIN_URL?: string;
  JELLYFIN_API_KEY?: string;
  MEDIA_API_URLS?: string;
  STREAM_API_URLS?: string;
  MEDIA_API_KEY?: string;
  STREAM_API_KEY?: string;
}

export interface MediaSourceAdapter {
  readonly name: string;
  isEnabled(env: MediaAdapterEnv): boolean;
  resolve(
    input: MediaLookupInput,
    env: MediaAdapterEnv
  ): Promise<MediaSourceResponse>;
}

const QUALITY_RANK: Record<string, number> = {
  "4k": 5,
  "2160p": 5,
  "1080p": 4,
  "720p": 3,
  "480p": 2,
  auto: 1,
};

function qualityScore(q: string): number {
  const lower = q.toLowerCase();
  for (const [k, score] of Object.entries(QUALITY_RANK)) {
    if (lower.includes(k)) return score;
  }
  return 0;
}

function inferFormat(url: string, explicit?: string): "hls" | "mp4" {
  if (explicit === "mp4" || /\.mp4(\?.*)?$/i.test(url)) return "mp4";
  return "hls";
}

/**
 * Adapter 1: S3 / Cloudflare R2 Hosted HLS/MP4 Storage
 * Expects either `<base>/<type>/<id>/master.m3u8` (movies) or
 * `<base>/tv/<id>/s<season>e<episode>/master.m3u8` (episodes).
 */
const r2StorageAdapter: MediaSourceAdapter = {
  name: "r2-storage",
  isEnabled: (env) => Boolean(env.MEDIA_R2_BASE_URL?.trim()),
  async resolve(input, env) {
    const base = (env.MEDIA_R2_BASE_URL || "").replace(/\/+$/, "");
    const relPath =
      input.type === "tv" && input.season && input.episode
        ? `tv/${input.mediaId}/s${input.season}e${input.episode}`
        : `movie/${input.mediaId}`;
    const hlsUrl = `${base}/${relPath}/master.m3u8`;

    try {
      const head = await fetch(hlsUrl, {
        method: "HEAD",
        signal: AbortSignal.timeout(4000),
      });
      if (!head.ok) return { sources: [], subtitles: [] };

      return {
        sources: [
          {
            id: "r2-primary-hls",
            label: "Primary CDN (HLS)",
            url: hlsUrl,
            format: "hls",
            quality: "1080p",
          },
        ],
        subtitles: [],
      };
    } catch {
      return { sources: [], subtitles: [] };
    }
  },
};

/**
 * Adapter 2: Cloudflare Stream Catalog
 * Resolves licensed Cloudflare Stream video UIDs from a JSON catalog map
 * keyed by `movie:<id>` or `tv:<id>:<season>:<episode>`.
 */
const cloudflareStreamAdapter: MediaSourceAdapter = {
  name: "cloudflare-stream",
  isEnabled: (env) =>
    Boolean(env.CF_STREAM_CUSTOMER_CODE?.trim() && env.CF_STREAM_CATALOG_URL?.trim()),
  async resolve(input, env) {
    const code = (env.CF_STREAM_CUSTOMER_CODE || "").trim();
    const catalogUrl = (env.CF_STREAM_CATALOG_URL || "").trim();
    const key =
      input.type === "tv" && input.season && input.episode
        ? `tv:${input.mediaId}:${input.season}:${input.episode}`
        : `${input.type}:${input.mediaId}`;

    try {
      const res = await fetch(catalogUrl, {
        signal: AbortSignal.timeout(4500),
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return { sources: [], subtitles: [] };
      const catalog = (await res.json()) as Record<
        string,
        { uid?: string; quality?: string; subtitles?: MediaSubtitleTrack[] }
      >;
      const entry = catalog[key];
      if (!entry?.uid) return { sources: [], subtitles: [] };

      return {
        sources: [
          {
            id: `cf-stream-${entry.uid}`,
            label: `Cloudflare Stream (${entry.quality || "Auto"})`,
            url: `https://customer-${code}.cloudflarestream.com/${entry.uid}/manifest/video.m3u8`,
            format: "hls",
            quality: entry.quality || "1080p",
          },
        ],
        subtitles: Array.isArray(entry.subtitles) ? entry.subtitles : [],
      };
    } catch {
      return { sources: [], subtitles: [] };
    }
  },
};

/**
 * Adapter 3: Self-Hosted Jellyfin Media Server
 * Queries the user's own authorized Jellyfin instance by TMDB ID.
 */
const jellyfinAdapter: MediaSourceAdapter = {
  name: "jellyfin",
  isEnabled: (env) =>
    Boolean(env.JELLYFIN_URL?.trim() && env.JELLYFIN_API_KEY?.trim()),
  async resolve(input, env) {
    const base = (env.JELLYFIN_URL || "").replace(/\/+$/, "");
    const apiKey = (env.JELLYFIN_API_KEY || "").trim();
    const itemType = input.type === "tv" ? "Episode" : "Movie";
    const searchUrl = new URL(`${base}/Items`);
    searchUrl.searchParams.set("Recursive", "true");
    searchUrl.searchParams.set("IncludeItemTypes", itemType);
    searchUrl.searchParams.set("AnyProviderIdEquals", `Tmdb.${input.mediaId}`);
    if (input.type === "tv" && input.season) {
      searchUrl.searchParams.set("ParentIndexNumber", String(input.season));
    }
    if (input.type === "tv" && input.episode) {
      searchUrl.searchParams.set("IndexNumber", String(input.episode));
    }

    try {
      const res = await fetch(searchUrl.toString(), {
        signal: AbortSignal.timeout(5000),
        headers: {
          Accept: "application/json",
          "X-Emby-Token": apiKey,
        },
      });
      if (!res.ok) return { sources: [], subtitles: [] };

      const json = (await res.json()) as {
        Items?: Array<{ Id?: string; Name?: string }>;
      };
      const item = json.Items?.[0];
      if (!item?.Id) return { sources: [], subtitles: [] };

      const hlsUrl = `${base}/Videos/${item.Id}/master.m3u8?api_key=${encodeURIComponent(
        apiKey
      )}&MediaSourceId=${item.Id}`;

      return {
        sources: [
          {
            id: `jellyfin-${item.Id}`,
            label: "Self-Hosted Jellyfin (HLS)",
            url: hlsUrl,
            format: "hls",
            quality: "1080p",
          },
        ],
        subtitles: [],
      };
    } catch {
      return { sources: [], subtitles: [] };
    }
  },
};

/**
 * Adapter 4: Configured External Authorized Media JSON APIs (Mux / Custom CDN)
 */
const customMediaApiAdapter: MediaSourceAdapter = {
  name: "custom-media-api",
  isEnabled: (env) =>
    Boolean((env.MEDIA_API_URLS || env.STREAM_API_URLS || "").trim()),
  async resolve(input, env) {
    const rawUrls = (env.MEDIA_API_URLS || env.STREAM_API_URLS || "")
      .split(",")
      .map((u) => u.trim())
      .filter((u) => u.startsWith("https://") || u.startsWith("http://"));

    const apiKey = env.MEDIA_API_KEY || env.STREAM_API_KEY;
    const settled = await Promise.allSettled(
      rawUrls.map(async (baseUrl, idx) => {
        const target = new URL(baseUrl);
        target.searchParams.set("mediaId", input.mediaId);
        target.searchParams.set("tmdbId", input.mediaId);
        target.searchParams.set("type", input.type);
        if (input.type === "tv" && input.season) {
          target.searchParams.set("season", String(input.season));
        }
        if (input.type === "tv" && input.episode) {
          target.searchParams.set("episode", String(input.episode));
        }

        const res = await fetch(target.toString(), {
          signal: AbortSignal.timeout(5000),
          headers: {
            Accept: "application/json",
            ...(apiKey ? { "X-API-Key": apiKey } : {}),
          },
        });
        if (!res.ok) return { sources: [], subtitles: [] };

        const data = (await res.json()) as {
          sources?: Array<{
            id?: string;
            label?: string;
            url?: string;
            format?: string;
            type?: string;
            quality?: string;
          }>;
          subtitles?: MediaSubtitleTrack[];
        };

        const sources: AuthorizedMediaSource[] = (data.sources || [])
          .filter((s) => s.url && /^https?:\/\//i.test(s.url))
          .map((s, i) => ({
            id: s.id || `cdn-${idx + 1}-${i + 1}`,
            label: s.label || `CDN ${idx + 1} (${s.quality || "Auto"})`,
            url: s.url!.trim(),
            format: inferFormat(s.url!, s.format || s.type),
            quality: s.quality || "Auto",
          }));

        const subtitles: MediaSubtitleTrack[] = (data.subtitles || []).filter(
          (t) => t.url && /^https?:\/\//i.test(t.url)
        );

        return { sources, subtitles };
      })
    );

    const sources: AuthorizedMediaSource[] = [];
    const subtitles: MediaSubtitleTrack[] = [];
    for (const r of settled) {
      if (r.status !== "fulfilled") continue;
      sources.push(...r.value.sources);
      subtitles.push(...r.value.subtitles);
    }
    return { sources, subtitles };
  },
};

export const MEDIA_ADAPTERS: readonly MediaSourceAdapter[] = [
  r2StorageAdapter,
  cloudflareStreamAdapter,
  jellyfinAdapter,
  customMediaApiAdapter,
];

export async function resolveAuthorizedMedia(
  input: MediaLookupInput,
  env: MediaAdapterEnv
): Promise<MediaSourceResponse> {
  const active = MEDIA_ADAPTERS.filter((a) => a.isEnabled(env));
  if (active.length === 0) {
    return { sources: [], subtitles: [] };
  }

  const settled = await Promise.allSettled(
    active.map((adapter) => adapter.resolve(input, env))
  );

  const seenUrls = new Set<string>();
  const seenSubs = new Set<string>();
  const sources: AuthorizedMediaSource[] = [];
  const subtitles: MediaSubtitleTrack[] = [];

  for (const res of settled) {
    if (res.status !== "fulfilled") continue;
    for (const src of res.value.sources) {
      if (seenUrls.has(src.url)) continue;
      seenUrls.add(src.url);
      sources.push(src);
    }
    for (const sub of res.value.subtitles) {
      const k = `${sub.lang}:${sub.url}`;
      if (seenSubs.has(k)) continue;
      seenSubs.add(k);
      subtitles.push(sub);
    }
  }

  sources.sort((a, b) => qualityScore(b.quality) - qualityScore(a.quality));
  return { sources, subtitles };
}
