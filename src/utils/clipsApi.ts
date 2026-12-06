import axios from "./axios";

export type ClipCategory = "Clip" | "Teaser" | "Featurette" | "Trailer";
export type ClipFeedType = "trending" | "latest";

export interface ClipItem {
  id: string;
  youtubeId: string;
  title: string;
  category: ClipCategory;
  categories: string[];
  tmdbId: number | null;
  imdbId: string | null;
  mediaType: "movie" | "tv";
  thumbnail: string;
  durationSec?: number;
  views?: number;
  publishedAt?: string;
  source: "kinocheck" | "tmdb";
}

export interface TmdbVideo {
  id?: string;
  key: string;
  name?: string;
  site: string;
  type: string;
  official?: boolean;
  published_at?: string;
}

const SHORT_FORM_RANK: Record<ClipCategory, number> = {
  Clip: 0,
  Teaser: 1,
  Featurette: 2,
  Trailer: 3,
};

const CLIPS_CACHE_PREFIX = "mz:clips:v1";
const CLIPS_TTL_MS = 15 * 60 * 1000; // 15 min client cache to preserve KinoCheck daily quota
const memoryCache = new Map<string, { value: ClipItem[]; expiresAt: number }>();

function readCache(key: string): ClipItem[] | null {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) return mem.value;
  if (mem) memoryCache.delete(key);

  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: ClipItem[]; expiresAt: number };
    if (parsed && Array.isArray(parsed.value) && parsed.expiresAt > now) {
      memoryCache.set(key, parsed);
      return parsed.value;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCache(key: string, value: ClipItem[]): void {
  const entry = { value, expiresAt: Date.now() + CLIPS_TTL_MS };
  if (memoryCache.size >= 24) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, entry);

  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearClipsCache(): void {
  memoryCache.clear();
  if (typeof window === "undefined") return;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(CLIPS_CACHE_PREFIX)) toRemove.push(k);
    }
    toRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore storage errors
  }
}

function normalizeCategory(rawCategories: string[], title = ""): ClipCategory {
  const joined = `${rawCategories.join(" ")} ${title}`.toLowerCase();
  if (/\bclip\b|\bscene\b|\bsneak peek\b/.test(joined)) return "Clip";
  if (/\bteaser\b/.test(joined)) return "Teaser";
  if (/\bfeaturette\b|\bbehind the scenes\b|\binterview\b/.test(joined)) {
    return "Featurette";
  }
  return "Trailer";
}

interface RawKinoCheckVideo {
  id?: string;
  youtube_video_id?: string;
  youtube_thumbnail?: string;
  title?: string;
  thumbnail?: string;
  duration?: number;
  views?: number;
  published?: string;
  categories?: string[];
  resource?: {
    tmdb_id?: number;
    imdb_id?: string;
    type?: string;
  };
  tmdb_id?: number;
  imdb_id?: string;
}

function parseKinoCheckResponse(payload: unknown): ClipItem[] {
  if (!payload || typeof payload !== "object") return [];

  let rawList: RawKinoCheckVideo[] = [];
  if (Array.isArray(payload)) {
    rawList = payload as RawKinoCheckVideo[];
  } else {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) {
      rawList = obj.data as RawKinoCheckVideo[];
    } else if (Array.isArray(obj.videos)) {
      rawList = obj.videos as RawKinoCheckVideo[];
    } else {
      // KinoCheck /trailers/trending returns numeric keys ("0", "1", ...) plus "_metadata"
      rawList = Object.entries(obj)
        .filter(([k, v]) => !k.startsWith("_") && v && typeof v === "object")
        .map(([, v]) => v as RawKinoCheckVideo);
    }
  }

  const seenYt = new Set<string>();
  const clips: ClipItem[] = [];

  for (const item of rawList) {
    const ytId = item.youtube_video_id?.trim();
    if (!ytId || seenYt.has(ytId)) continue;
    seenYt.add(ytId);

    const rawCats = Array.isArray(item.categories) ? item.categories : [];
    const title = item.title?.trim() || "Movie Clip";
    const category = normalizeCategory(rawCats, title);
    const tmdbId =
      typeof item.resource?.tmdb_id === "number"
        ? item.resource.tmdb_id
        : typeof item.tmdb_id === "number"
          ? item.tmdb_id
          : null;
    const imdbId = item.resource?.imdb_id || item.imdb_id || null;
    const mediaType: "movie" | "tv" =
      item.resource?.type === "show" || item.resource?.type === "tv"
        ? "tv"
        : "movie";

    clips.push({
      id: item.id || `kc-${ytId}`,
      youtubeId: ytId,
      title,
      category,
      categories: rawCats,
      tmdbId,
      imdbId,
      mediaType,
      thumbnail:
        item.thumbnail ||
        item.youtube_thumbnail ||
        `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      durationSec: typeof item.duration === "number" ? item.duration : undefined,
      views: typeof item.views === "number" ? item.views : undefined,
      publishedAt: item.published,
      source: "kinocheck",
    });
  }

  // Strictly prioritize short-form categories (Clip -> Teaser -> Featurette -> Trailer)
  clips.sort((a, b) => {
    const rankDiff = SHORT_FORM_RANK[a.category] - SHORT_FORM_RANK[b.category];
    if (rankDiff !== 0) return rankDiff;
    return (b.views || 0) - (a.views || 0);
  });

  return clips;
}

/**
 * Strictly selects short-form TMDB videos in priority order:
 * 1. Clip  2. Teaser  3. Trailer (fallback only when neither Clip nor Teaser exists).
 */
export function selectBestShortVideo(
  videos: TmdbVideo[] | null | undefined
): TmdbVideo | null {
  if (!Array.isArray(videos) || videos.length === 0) return null;

  const playable = videos.filter(
    (v) => v?.key && (v.site === "YouTube" || v.site === "Vimeo")
  );
  if (playable.length === 0) return null;

  const pickByType = (targetType: string) => {
    const matches = playable.filter((v) => v.type === targetType);
    if (matches.length === 0) return null;
    return (
      matches.find((v) => v.site === "YouTube" && v.official) ||
      matches.find((v) => v.site === "YouTube") ||
      matches[0]
    );
  };

  return (
    pickByType("Clip") ||
    pickByType("Teaser") ||
    pickByType("Trailer") ||
    playable[0]
  );
}

/**
 * Per-title TMDB /videos fallback for when KinoCheck has no clip for a title.
 */
export async function fetchTmdbShortClip(
  mediaType: "movie" | "tv",
  tmdbId: number,
  title?: string,
  signal?: AbortSignal
): Promise<ClipItem | null> {
  try {
    const { data } = await axios.get(`/${mediaType}/${tmdbId}/videos`, {
      signal,
    });
    const best = selectBestShortVideo(data?.results);
    if (!best || best.site !== "YouTube") return null;

    const category: ClipCategory =
      best.type === "Clip"
        ? "Clip"
        : best.type === "Teaser"
          ? "Teaser"
          : best.type === "Featurette"
            ? "Featurette"
            : "Trailer";

    return {
      id: `tmdb-${mediaType}-${tmdbId}-${best.key}`,
      youtubeId: best.key,
      title: title ? `${title} · ${best.name || category}` : best.name || category,
      category,
      categories: [category],
      tmdbId,
      imdbId: null,
      mediaType,
      thumbnail: `https://i.ytimg.com/vi/${best.key}/hqdefault.jpg`,
      publishedAt: best.published_at,
      source: "tmdb",
    };
  } catch {
    return null;
  }
}

async function fetchTmdbFallbackFeed(
  page: number,
  signal?: AbortSignal
): Promise<ClipItem[]> {
  const { data } = await axios.get("/trending/movie/week", {
    params: { page },
    signal,
  });
  const movies: Array<{ id: number; title?: string; name?: string }> = (
    data?.results || []
  ).slice(0, 10);

  const settled = await Promise.allSettled(
    movies.map((m) =>
      fetchTmdbShortClip("movie", m.id, m.title || m.name, signal)
    )
  );

  const clips: ClipItem[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled" && res.value) {
      clips.push(res.value);
    }
  }

  clips.sort((a, b) => SHORT_FORM_RANK[a.category] - SHORT_FORM_RANK[b.category]);
  return clips;
}

/**
 * Fetches a batch of short-form clips from KinoCheck (1 GET request per page),
 * with client + edge caching and automatic TMDB /videos fallback.
 */
export async function fetchReelsFeed({
  feed = "trending",
  page = 1,
  limit = 25,
  signal,
}: {
  feed?: ClipFeedType;
  page?: number;
  limit?: number;
  signal?: AbortSignal;
}): Promise<ClipItem[]> {
  const cacheKey = `${CLIPS_CACHE_PREFIX}:${feed}:${page}:${limit}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  const query = `?language=en&limit=${limit}&page=${page}`;
  const endpoints = [
    `/api/kinocheck/trailers/${feed}${query}`,
    `https://api.kinocheck.com/trailers/${feed}${query}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) continue;

      const text = await res.text();
      if (!text.trim().startsWith("{") && !text.trim().startsWith("[")) {
        continue;
      }

      const parsed = parseKinoCheckResponse(JSON.parse(text));
      if (parsed.length > 0) {
        writeCache(cacheKey, parsed);
        return parsed;
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        throw err;
      }
      // Try next endpoint / TMDB fallback
    }
  }

  // Fallback to TMDB /videos prioritizing Clip -> Teaser -> Trailer
  const fallback = await fetchTmdbFallbackFeed(page, signal);
  if (fallback.length > 0) {
    writeCache(cacheKey, fallback);
  }
  return fallback;
}

export interface DirectVideoInfo {
  url: string;
  mimeType: string;
  definition?: string;
}

const DIRECT_VIDEO_TTL_MS = 30 * 60 * 1000;
const directVideoCache = new Map<
  string,
  { value: DirectVideoInfo | null; expiresAt: number }
>();
const directVideoInFlight = new Map<string, Promise<DirectVideoInfo | null>>();

/**
 * Resolves a direct native MP4 video URL from IMDb via /api/imdb-video.
 * Cached in memory with in-flight deduplication; returns null if unavailable
 * so callers can seamlessly fall back to YouTube embed.
 */
export async function resolveDirectVideo(
  imdbId: string | null | undefined,
  signal?: AbortSignal
): Promise<DirectVideoInfo | null> {
  const cleanId = imdbId?.trim();
  if (!cleanId || !/^tt\d{5,10}$/i.test(cleanId)) return null;

  const key = cleanId.toLowerCase();
  const now = Date.now();
  const cached = directVideoCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const existing = directVideoInFlight.get(key);
  if (existing) return existing;

  const promise = (async (): Promise<DirectVideoInfo | null> => {
    try {
      const res = await fetch(
        `/api/imdb-video?imdbId=${encodeURIComponent(cleanId)}`,
        { signal, headers: { Accept: "application/json" } }
      );
      if (!res.ok) return null;
      const text = await res.text();
      if (!text.trim().startsWith("{")) return null;
      const data = JSON.parse(text) as {
        url?: string | null;
        mimeType?: string;
        definition?: string;
      };
      const result: DirectVideoInfo | null = data?.url
        ? {
            url: data.url,
            mimeType: data.mimeType || "video/mp4",
            definition: data.definition,
          }
        : null;

      if (directVideoCache.size >= 60) {
        const oldest = directVideoCache.keys().next().value;
        if (oldest !== undefined) directVideoCache.delete(oldest);
      }
      directVideoCache.set(key, {
        value: result,
        expiresAt: Date.now() + DIRECT_VIDEO_TTL_MS,
      });
      return result;
    } catch {
      return null;
    } finally {
      directVideoInFlight.delete(key);
    }
  })();

  directVideoInFlight.set(key, promise);
  return promise;
}
