import React, { useEffect, useState, useCallback } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { MovieDetails, TorrentInfo } from "../../types/torrent";
import { TorrentList } from "../common/TorrentList";
import {
  calculateTrustScore,
  sortTorrents,
  isExactMatch,
} from "../../utils/torrentUtils";
import {
  ytsMovieCache,
  getPreferredYtsRoute,
  setPreferredYtsRoute,
  isLowRamOrReducedMotion,
} from "../../utils/downloadCache";
import { Movie } from "@/types/movie";
import LoadingIndicator from "./LoadingIndicator";
import { Download, AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";
import toast from "react-hot-toast";

interface MovieProcessProps {
  content: Movie | null;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  itemsPerPage: number;
}

interface YtsMovie {
  id: number;
  title: string;
  title_long?: string;
  imdb_code: string;
  year: number;
  rating?: number;
  runtime?: number;
  genres?: string[];
  language?: string;
  description_full?: string;
  yt_trailer_code?: string;
  torrents?: (TorrentInfo & { url?: string })[];
}

const YTS_PROXY_ROUTES = [
  "/api/yts",
  "/api/yts2",
  "/api/yts3",
  "/api/yts4",
  "/api/yts5",
  "/api/yts6",
  "/api/yts7",
  "/api/yts8",
];

const MAGNET_TRACKERS = [
  "udp://open.demonii.com:1337/announce",
  "udp://tracker.openbittorrent.com:80",
  "udp://tracker.coppersurfer.tk:6969",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://glotorrents.pw:6969/announce",
  "udp://p4p.arenabg.com:1337",
  "udp://tracker.leechers-paradise.org:6969",
];

const ENCODED_TRACKERS = MAGNET_TRACKERS.map(
  (t) => `&tr=${encodeURIComponent(t)}`
).join("");

interface MagnetApiItem {
  name?: string;
  details?: string;
  infoHash?: string;
  magnet?: string;
}

async function fetchTorrentioFallback(
  imdbId: string,
  signal?: AbortSignal
): Promise<TorrentInfo[]> {
  try {
    const res = await fetch(
      `/api/magnets?imdbId=${encodeURIComponent(imdbId)}&type=movie`,
      { signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as { magnets?: MagnetApiItem[] };
    const mapped: TorrentInfo[] = (json.magnets || [])
      .filter((m) => Boolean(m.magnet || m.infoHash))
      .map((m) => {
        const combined = `${m.name || ""} ${m.details || ""}`;
        const qualityMatch = combined.match(/\b(2160p|4K|1080p|720p|480p)\b/i);
        const quality = qualityMatch
          ? qualityMatch[1].toUpperCase() === "4K"
            ? "2160p"
            : qualityMatch[1].toLowerCase()
          : "HD";
        const sizeMatch = (m.details || "").match(/💾\s*([\d.]+\s*[GMK]B)/i);
        const seedsMatch = (m.details || "").match(/👤\s*(\d+)/);
        const seeds = seedsMatch ? parseInt(seedsMatch[1], 10) : 0;
        const size = sizeMatch ? sizeMatch[1] : "Unknown";
        const typeMatch = combined.match(/\b(BluRay|WEB-DL|WEBRip|HDRip|CAM|REMUX)\b/i);
        const base: TorrentInfo = {
          url: m.magnet || "",
          quality,
          resolution: quality,
          type: typeMatch ? typeMatch[1] : "WEB-DL",
          provider: "Torrentio",
          is_main_movie: true,
          seeds,
          peers: 0,
          size,
          size_bytes: 0,
          hash: m.infoHash || "",
          infoHash: m.infoHash || "",
          magnetLink: m.magnet || "",
          download_url: "",
          trustScore: 0,
          date_uploaded: "",
        };
        return {
          ...base,
          trustScore: calculateTrustScore(base),
        };
      });
    return sortTorrents(mapped);
  } catch {
    return [];
  }
}

function buildMagnetUrl(hash: string, title: string): string {
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(
    title || "movie"
  )}${ENCODED_TRACKERS}`;
}

async function proxyFetch(
  proxyBase: string,
  apiPath: string,
  outerSignal?: AbortSignal,
  timeoutMs = 4500
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException("Aborted", "AbortError");
    }
    outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }

  try {
    const res = await fetch(`${proxyBase}${apiPath}`, {
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text?.trim()) throw new Error("Empty response");
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") throw new Error("Invalid JSON");
    if (parsed.status && parsed.status !== "ok") {
      throw new Error(`Mirror status: ${String(parsed.status)}`);
    }
    return parsed;
  } finally {
    clearTimeout(timeoutId);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

/**
 * Races YTS proxy mirrors in parallel batches, immediately aborting losing
 * mirror requests as soon as the fastest mirror responds.
 */
async function ytsGet(
  apiPath: string,
  outerSignal?: AbortSignal,
  onStage?: (msg: string) => void
): Promise<{ data: Record<string, unknown>; route: string } | null> {
  if (outerSignal?.aborted) return null;

  const preferred = getPreferredYtsRoute();
  if (preferred) {
    try {
      const data = await proxyFetch(preferred, apiPath, outerSignal, 3200);
      return { data, route: preferred };
    } catch {
      if (outerSignal?.aborted) return null;
      setPreferredYtsRoute(null);
    }
  }

  const remaining = preferred
    ? YTS_PROXY_ROUTES.filter((r) => r !== preferred)
    : YTS_PROXY_ROUTES;
  const batches = [remaining.slice(0, 4), remaining.slice(4)].filter(
    (b) => b.length > 0
  );

  for (let i = 0; i < batches.length; i++) {
    if (outerSignal?.aborted) return null;
    if (i > 0) {
      onStage?.("Trying backup release mirrors...");
    }

    const batch = batches[i];
    const batchController = new AbortController();
    const onOuterAbort = () => batchController.abort();
    outerSignal?.addEventListener("abort", onOuterAbort, { once: true });

    try {
      const winner = await new Promise<{
        data: Record<string, unknown>;
        route: string;
      }>((resolve, reject) => {
        let failed = 0;
        let settled = false;
        batch.forEach((route) => {
          proxyFetch(route, apiPath, batchController.signal, 4200)
            .then((data) => {
              if (settled) return;
              settled = true;
              // Abort slower losing mirrors immediately
              batchController.abort();
              resolve({ data, route });
            })
            .catch(() => {
              failed += 1;
              if (!settled && failed === batch.length) {
                reject(new Error("Batch failed"));
              }
            });
        });
      });

      setPreferredYtsRoute(winner.route);
      return winner;
    } catch {
      // Try next batch
    } finally {
      outerSignal?.removeEventListener("abort", onOuterAbort);
    }
  }

  return null;
}

function mapTorrents(md: YtsMovie): TorrentInfo[] {
  if (!md.torrents?.length) return [];
  const labelTitle = md.title_long || md.title || "movie";
  return sortTorrents(
    md.torrents.map((t) => {
      const hash = t.hash || t.infoHash || "";
      return {
        ...t,
        title: `${md.title} ${md.year ? `(${md.year})` : ""} - ${t.quality} ${t.type}`,
        source: "YTS",
        trustScore: calculateTrustScore(t),
        download_count: (t.seeds || 0) + (t.peers || 0),
        uploader: "YTS.MX",
        language: md.language || "English",
        description: md.description_full || "",
        rating: md.rating,
        runtime: md.runtime,
        genres: md.genres,
        is_main_movie: true,
        imdb_code: md.imdb_code,
        yt_trailer_code: md.yt_trailer_code,
        download_url: t.url || t.download_url,
        magnetLink: hash ? buildMagnetUrl(hash, labelTitle) : t.magnetLink || "",
        quality_details: `${t.quality} ${t.type}`,
        resolution: t.quality,
        encoding: t.type,
        hash,
        infoHash: hash,
      };
    })
  );
}

export const MovieProcess = React.memo(
  ({ content, currentPage, setCurrentPage, itemsPerPage }: MovieProcessProps) => {
    const cacheKey = content
      ? `${content.id}:${content.imdb_id || content.title || ""}`
      : "";
    const cached = cacheKey ? ytsMovieCache.get(cacheKey) : undefined;

    const [isLoading, setIsLoading] = useState(!cached);
    const [loadingStage, setLoadingStage] = useState(
      "Scanning fastest release mirrors"
    );
    const [unreachable, setUnreachable] = useState(false);
    const [notFound, setNotFound] = useState(cached?.status === "not_found");
    const [retryCount, setRetryCount] = useState(0);
    const [downloadingHash, setDownloadingHash] = useState<string | null>(null);
    const [ytsMovie, setYtsMovie] = useState<MovieDetails | null>(
      cached?.ytsMovie ?? null
    );
    const [torrents, setTorrents] = useState<TorrentInfo[]>(
      cached?.torrents ?? []
    );

    const handleTorrentDownload = useCallback(
      async (torrent: TorrentInfo) => {
        if (!torrent.download_url) return;
        const hashKey = torrent.hash || torrent.infoHash || torrent.download_url;
        setDownloadingHash(hashKey);
        try {
          const response = await fetch(torrent.download_url, {
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const blob = await response.blob();
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${ytsMovie?.title_long || content?.title || "movie"}-${
            torrent.quality
          }.torrent`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.URL.revokeObjectURL(url);
          toast.success(`Downloading ${torrent.quality} .torrent file`);
        } catch {
          // Seamless fallback when direct blob fetch is blocked by CORS
          window.open(torrent.download_url, "_blank", "noopener,noreferrer");
          toast.success("Opened direct .torrent download");
        } finally {
          setDownloadingHash(null);
        }
      },
      [ytsMovie?.title_long, content?.title]
    );

    const handleMagnetDownload = useCallback(
      (torrent: TorrentInfo) => {
        const hash = torrent.hash || torrent.infoHash;
        const magnet =
          torrent.magnetLink ||
          (hash
            ? buildMagnetUrl(hash, ytsMovie?.title_long || content?.title || "")
            : "");
        if (!magnet) return;
        const link = document.createElement("a");
        link.href = magnet;
        link.rel = "noopener noreferrer";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      },
      [ytsMovie?.title_long, content?.title]
    );

    const handleCopyMagnet = useCallback(
      async (torrent: TorrentInfo) => {
        const hash = torrent.hash || torrent.infoHash;
        const magnet =
          torrent.magnetLink ||
          (hash
            ? buildMagnetUrl(hash, ytsMovie?.title_long || content?.title || "")
            : "");
        if (!magnet) return;
        try {
          await navigator.clipboard.writeText(magnet);
          toast.success("Magnet link copied to clipboard");
        } catch {
          toast.error("Couldn't copy magnet link");
        }
      },
      [ytsMovie?.title_long, content?.title]
    );

    useEffect(() => {
      if (!content?.title) return;

      if (retryCount === 0 && cacheKey) {
        const hit = ytsMovieCache.get(cacheKey);
        if (hit) {
          setYtsMovie(hit.ytsMovie);
          setTorrents(hit.torrents);
          setNotFound(hit.status === "not_found");
          setUnreachable(false);
          setIsLoading(false);
          return;
        }
      }

      const controller = new AbortController();

      const run = async () => {
        setIsLoading(true);
        setLoadingStage("Scanning fastest release mirrors");
        setUnreachable(false);
        setNotFound(false);
        setTorrents([]);
        setYtsMovie(null);

        const releaseYear = content.release_date?.split("-")[0] || "";
        const q1 = encodeURIComponent(content.imdb_id || content.title);
        const q2 = encodeURIComponent(content.title);

        type ListResp = { data?: { movies?: YtsMovie[] } };

        let result = await ytsGet(
          `/list_movies.json?query_term=${q1}`,
          controller.signal,
          setLoadingStage
        );
        if (controller.signal.aborted) return;
        let movies = (result?.data as ListResp)?.data?.movies;

        if (!movies?.length && content.imdb_id && content.title) {
          setLoadingStage("Matching title across release index...");
          result = await ytsGet(
            `/list_movies.json?query_term=${q2}`,
            controller.signal,
            setLoadingStage
          );
          if (controller.signal.aborted) return;
          movies = (result?.data as ListResp)?.data?.movies;
        }

        if (!result || !movies?.length) {
          if (content.imdb_id) {
            setLoadingStage("Checking Torrentio magnet index...");
            const fallbackTorrents = await fetchTorrentioFallback(
              content.imdb_id,
              controller.signal
            );
            if (controller.signal.aborted) return;
            if (fallbackTorrents.length > 0) {
              if (cacheKey) {
                ytsMovieCache.set(cacheKey, {
                  status: "ok",
                  ytsMovie: null,
                  torrents: fallbackTorrents,
                });
              }
              setTorrents(fallbackTorrents);
              setIsLoading(false);
              return;
            }
          }

          if (!result) {
            setUnreachable(true);
            setIsLoading(false);
            return;
          }

          if (cacheKey) {
            ytsMovieCache.set(cacheKey, {
              status: "not_found",
              ytsMovie: null,
              torrents: [],
            });
          }
          setNotFound(true);
          setIsLoading(false);
          return;
        }

        const matched =
          movies.find((m) => m.imdb_code === content.imdb_id) ??
          movies.find((m) =>
            isExactMatch(m.title, content.title!, releaseYear)
          ) ??
          movies[0];

        const movieDetails = matched as unknown as MovieDetails;
        setYtsMovie(movieDetails);

        // Use torrents directly from /list_movies.json when present (saves a 2nd round-trip)
        let resolvedTorrents = mapTorrents(matched);

        if (!resolvedTorrents.length) {
          setLoadingStage("Collecting quality details...");
          const detailsResult = await ytsGet(
            `/movie_details.json?movie_id=${matched.id}`,
            controller.signal
          );
          if (controller.signal.aborted) return;
          type DetailsResp = {
            status?: string;
            data?: { movie?: YtsMovie };
          };
          const details = detailsResult?.data as DetailsResp | null;
          if (details?.status === "ok" && details.data?.movie) {
            resolvedTorrents = mapTorrents(details.data.movie);
          }
        }

        if (resolvedTorrents.length) {
          if (cacheKey) {
            ytsMovieCache.set(cacheKey, {
              status: "ok",
              ytsMovie: movieDetails,
              torrents: resolvedTorrents,
            });
          }
          setTorrents(resolvedTorrents);
        } else {
          if (cacheKey) {
            ytsMovieCache.set(cacheKey, {
              status: "not_found",
              ytsMovie: movieDetails,
              torrents: [],
            });
          }
          setNotFound(true);
        }

        setIsLoading(false);
      };

      run();
      return () => {
        controller.abort();
      };
    }, [
      cacheKey,
      content?.id,
      content?.title,
      content?.release_date,
      content?.imdb_id,
      retryCount,
    ]);

    const reduceMotion = isLowRamOrReducedMotion();
    const stateKey = isLoading
      ? "loading"
      : unreachable
      ? "unreachable"
      : notFound
      ? "not-found"
      : "ready";

    return (
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={stateKey}
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
          transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
        >
          {isLoading ? (
            <LoadingIndicator
              variant="movie"
              statusText={loadingStage}
              rows={4}
            />
          ) : unreachable ? (
            <div className="glass-chip flex flex-col items-center gap-5 p-8 rounded-[20px] text-center">
              <AlertTriangle className="w-10 h-10 text-amber-400" />
              <div>
                <p className="text-white font-semibold text-lg">
                  Download Service Unavailable
                </p>
                <p className="text-neutral-400 text-sm mt-1 max-w-sm">
                  All YTS mirror servers are currently unreachable. This may be a
                  temporary outage. Try again shortly or search manually.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-3">
                <button
                  onClick={() => setRetryCount((c) => c + 1)}
                  className="btn-glass px-4 py-2 text-sm"
                >
                  <RefreshCw className="w-4 h-4" />
                  Retry
                </button>
                {content?.title && (
                  <a
                    href={`https://yts.ag/browse-movies/${encodeURIComponent(
                      content.title
                    )}/all/all/0/latest/0/all`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary px-4 py-2 text-sm"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Search on YTS
                  </a>
                )}
              </div>
            </div>
          ) : notFound ? (
            <div className="glass-chip flex flex-col items-center gap-4 p-8 rounded-[20px] text-center">
              <Download className="w-10 h-10 text-neutral-400" />
              <div>
                <p className="text-white font-semibold text-lg">
                  Not Available on YTS
                </p>
                <p className="text-neutral-400 text-sm mt-1">
                  This title isn't indexed on YTS yet.
                </p>
              </div>
              {content?.title && (
                <a
                  href={`https://yts.ag/browse-movies/${encodeURIComponent(
                    content.title
                  )}/all/all/0/latest/0/all`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-glass px-4 py-2 text-sm"
                >
                  <ExternalLink className="w-4 h-4" />
                  Search "{content.title}" on YTS
                </a>
              )}
            </div>
          ) : (
            <TorrentList
              torrents={torrents}
              currentPage={currentPage}
              itemsPerPage={itemsPerPage || 5}
              onPageChange={setCurrentPage}
              onDownload={handleTorrentDownload}
              onMagnetDownload={handleMagnetDownload}
              onCopyMagnet={handleCopyMagnet}
              downloadingHash={downloadingHash}
            />
          )}
        </motion.div>
      </AnimatePresence>
    );
  }
);
