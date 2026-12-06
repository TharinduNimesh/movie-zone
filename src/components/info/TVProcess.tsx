import React, { useEffect, useState, useCallback, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { LIQUID_LENS_CLASS } from "../common/LiquidGlassControls";
import { Movie, TMDBEpisode, TMDBSeason } from "../../types/movie";
import ErrorMessage from "./ErrorMessage";
import EpisodeList from "./EpisodeList";
import axios from "axios";
import { TorrentInfo } from "@/types/torrent";
import LoadingIndicator from "./LoadingIndicator";
import { addToWatchHistory } from "../../hooks/useWatchHistory";
import {
  eztvShowCache,
  seasonEpisodesCache,
  GroupedShowTorrents,
  isLowRamOrReducedMotion,
} from "../../utils/downloadCache";

interface TVProcessProps {
  content: Movie;
  selectedSeason: number;
  setSelectedSeason: (season: number) => void;
  selectedQuality: string;
  setSelectedQuality: (quality: string) => void;
  currentPage: number | null;
  setCurrentPage: (page: number) => void;
  itemsPerPage: number;
  activeEpisode: number;
}

const EZTV_BASE_URL = "/api/eztv";
const EZTV_MAX_BG_PAGES = 5;

interface EztvTorrent {
  id: number;
  title: string;
  season: string;
  episode: string;
  hash: string;
  magnet_url: string;
  torrent_url: string;
  size_bytes: string;
  seeds: number;
  peers: number;
  date_released_unix: number;
}

interface EztvResponse {
  torrents_count?: number;
  limit?: number;
  page?: number;
  torrents?: EztvTorrent[];
}

const EMPTY_SEASON_TORRENTS: { [ep: string]: TorrentInfo[] } = {};

// Deduplicates concurrent season fetches (e.g., hover prefetch + immediate click)
const inflightSeasonRequests = new Map<string, Promise<TMDBEpisode[]>>();

function parseQuality(title: string): string {
  if (/2160p|4k/i.test(title)) return "2160p";
  if (/1080p/i.test(title)) return "1080p";
  if (/720p/i.test(title)) return "720p";
  if (/480p/i.test(title)) return "480p";
  return "Unknown";
}

const EZTV_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://exodus.desync.com:6969/announce",
]
  .map((t) => `tr=${encodeURIComponent(t)}`)
  .join("&");

function buildMagnetFallback(hash?: string, title?: string): string {
  if (!hash) return "";
  return `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title || hash)}&${EZTV_TRACKERS}`;
}

function mergeEztvTorrents(
  base: GroupedShowTorrents,
  rawTorrents: EztvTorrent[]
): { grouped: GroupedShowTorrents; changed: boolean } {
  if (!rawTorrents.length) {
    return { grouped: base, changed: false };
  }

  const seenHashes = new Set<string>();
  for (const sKey of Object.keys(base)) {
    const eps = base[Number(sKey)];
    for (const eKey of Object.keys(eps)) {
      for (const item of eps[Number(eKey)]) {
        if (item.hash) seenHashes.add(item.hash);
      }
    }
  }

  let next: GroupedShowTorrents | null = null;
  const touchedSeasons = new Set<number>();
  const touchedEpisodes = new Map<number, Set<number>>();

  for (const t of rawTorrents) {
    const sNum = parseInt(t.season, 10);
    const eNum = parseInt(t.episode, 10);
    if (!sNum || !eNum) continue;
    if (t.hash && seenHashes.has(t.hash)) continue;
    if (t.hash) seenHashes.add(t.hash);

    if (!next) {
      next = { ...base };
    }
    if (!touchedSeasons.has(sNum)) {
      touchedSeasons.add(sNum);
      next[sNum] = base[sNum] ? { ...base[sNum] } : {};
    }
    let epSet = touchedEpisodes.get(sNum);
    if (!epSet) {
      epSet = new Set<number>();
      touchedEpisodes.set(sNum, epSet);
    }
    if (!epSet.has(eNum)) {
      epSet.add(eNum);
      next[sNum][eNum] = base[sNum]?.[eNum] ? [...base[sNum][eNum]] : [];
    }

    const quality = parseQuality(t.title);
    const sizeNum = parseInt(t.size_bytes, 10) || 0;
    const magnetLink = t.magnet_url || buildMagnetFallback(t.hash, t.title);

    next[sNum][eNum].push({
      url: t.torrent_url,
      hash: t.hash,
      quality,
      type: "web",
      seeds: t.seeds || 0,
      peers: t.peers || 0,
      size: sizeNum
        ? `${(sizeNum / 1073741824).toFixed(2)} GB`
        : "Unknown",
      infoHash: t.hash,
      provider: "EZTV",
      resolution: quality,
      is_main_movie: false,
      download_url: t.torrent_url,
      magnetLink,
      trustScore: t.seeds > 50 ? 90 : t.seeds > 10 ? 70 : 50,
      size_bytes: sizeNum,
      date_uploaded: t.date_released_unix
        ? new Date(t.date_released_unix * 1000).toISOString()
        : "",
    });
  }

  if (!next) {
    return { grouped: base, changed: false };
  }

  for (const [sNum, epSet] of touchedEpisodes) {
    for (const eNum of epSet) {
      next[sNum][eNum].sort((a, b) => (b.seeds || 0) - (a.seeds || 0));
    }
  }

  return { grouped: next, changed: true };
}

async function fetchSeasonEpisodesCached(
  tvId: number,
  seasonNumber: number
): Promise<TMDBEpisode[]> {
  const cacheKey = `${tvId}:${seasonNumber}`;
  const cached = seasonEpisodesCache.get(cacheKey);
  if (cached) return cached;

  const existing = inflightSeasonRequests.get(cacheKey);
  if (existing) return existing;

  const promise = axios
    .get(
      `https://api.themoviedb.org/3/tv/${tvId}/season/${seasonNumber}?api_key=${
        import.meta.env.VITE_TMDB_API_KEY
      }`
    )
    .then((res) => {
      // crew/guest_stars are ~95% of the payload, unused, and would be serialized to sessionStorage
      const fetchedEps: TMDBEpisode[] = (res.data?.episodes || []).map(
        (ep: TMDBEpisode) => ({ ...ep, crew: undefined, guest_stars: undefined })
      );
      seasonEpisodesCache.set(cacheKey, fetchedEps);
      return fetchedEps;
    })
    .finally(() => {
      inflightSeasonRequests.delete(cacheKey);
    });

  inflightSeasonRequests.set(cacheKey, promise);
  return promise;
}

export const TVProcess = React.memo(
  ({
    content,
    selectedSeason,
    setSelectedSeason,
    selectedQuality,
    setSelectedQuality,
    currentPage,
    setCurrentPage,
    itemsPerPage,
    activeEpisode,
  }: TVProcessProps) => {
    const initialSeasonCacheKey =
      content?.id && selectedSeason ? `${content.id}:${selectedSeason}` : "";
    const initialCachedEpisodes = initialSeasonCacheKey
      ? seasonEpisodesCache.get(initialSeasonCacheKey) ?? []
      : [];
    const initialNumericImdb = content?.imdb_id?.replace(/^tt/i, "") || "";
    const initialCachedTorrents = initialNumericImdb
      ? eztvShowCache.get(initialNumericImdb)?.grouped ?? {}
      : {};

    const [seasons, setSeasons] = useState<TMDBSeason[]>(() => {
      const embedded = (content as Movie & { seasons?: TMDBSeason[] }).seasons;
      return Array.isArray(embedded)
        ? embedded.filter((s) => s.season_number > 0)
        : [];
    });
    const [episodes, setEpisodes] = useState<TMDBEpisode[]>(
      initialCachedEpisodes
    );
    const [torrentsBySeason, setTorrentsBySeason] = useState<{
      [season: number]: { [ep: string]: TorrentInfo[] };
    }>(initialCachedTorrents);
    const torrentsBySeasonRef = useRef<{
      [season: number]: { [ep: string]: TorrentInfo[] };
    }>(initialCachedTorrents);
    const prevContentIdRef = useRef(content?.id);

    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loadingSeasonNumber, setLoadingSeasonNumber] = useState<
      number | null
    >(null);
    const [isFetchingTorrents, setIsFetchingTorrents] = useState(false);
    const [isSeasonDropdownOpen, setIsSeasonDropdownOpen] = useState(false);
    const seasonListRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const [showNavigation, setShowNavigation] = useState(false);

    const reduceMotion = isLowRamOrReducedMotion();

    const scrollSeasons = useCallback((direction: "left" | "right") => {
      if (!seasonListRef.current) return;
      const scrollAmount = 280;
      const currentScroll = seasonListRef.current.scrollLeft;
      seasonListRef.current.scrollTo({
        left:
          direction === "left"
            ? currentScroll - scrollAmount
            : currentScroll + scrollAmount,
        behavior: "smooth",
      });
    }, []);

    const checkNavigationNeeded = useCallback(() => {
      if (seasonListRef.current) {
        const { scrollWidth, clientWidth } = seasonListRef.current;
        setShowNavigation(scrollWidth > clientWidth);
      }
    }, []);

    useEffect(() => {
      checkNavigationNeeded();
      let rafId: number | null = null;
      const handleResize = () => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          checkNavigationNeeded();
        });
      };
      window.addEventListener("resize", handleResize, { passive: true });
      return () => {
        window.removeEventListener("resize", handleResize);
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
        }
      };
    }, [checkNavigationNeeded, seasons]);

    // A linked or resumed season can be far along the tab strip
    useEffect(() => {
      const list = seasonListRef.current;
      const tab = list?.querySelector<HTMLElement>('[aria-current="true"]');
      if (list && tab) list.scrollLeft = tab.offsetLeft - list.clientWidth / 2;
    }, [seasons]);

    useEffect(() => {
      const handleOutside = (e: MouseEvent) => {
        if (
          dropdownRef.current &&
          !dropdownRef.current.contains(e.target as Node)
        ) {
          setIsSeasonDropdownOpen(false);
        }
      };
      if (isSeasonDropdownOpen) {
        document.addEventListener("mousedown", handleOutside);
      }
      return () => document.removeEventListener("mousedown", handleOutside);
    }, [isSeasonDropdownOpen]);

    // Reset per-show season torrent/episode state if content.id changes without unmount
    useEffect(() => {
      if (prevContentIdRef.current !== content?.id) {
        prevContentIdRef.current = content?.id;
        const nextImdb = content?.imdb_id?.replace(/^tt/i, "") || "";
        const cachedShow = nextImdb
          ? eztvShowCache.get(nextImdb)?.grouped ?? {}
          : {};
        torrentsBySeasonRef.current = cachedShow;
        setTorrentsBySeason(cachedShow);
        setEpisodes([]);
      }
    }, [content?.id, content?.imdb_id]);

    // Fetch seasons (reuse content.seasons when already present from Info.tsx)
    useEffect(() => {
      if (!content?.id) return;
      const controller = new AbortController();

      const fetchSeasons = async () => {
        const embeddedSeasons = (
          content as Movie & { seasons?: TMDBSeason[] }
        ).seasons;
        if (Array.isArray(embeddedSeasons) && embeddedSeasons.length > 0) {
          const filtered = embeddedSeasons.filter((s) => s.season_number > 0);
          setSeasons(filtered);
          if (!selectedSeason && filtered.length > 0) {
            setSelectedSeason(filtered[0].season_number);
          }
          return;
        }

        setIsLoading(true);
        try {
          const response = await axios.get(
            `https://api.themoviedb.org/3/tv/${content.id}?api_key=${
              import.meta.env.VITE_TMDB_API_KEY
            }`,
            { signal: controller.signal }
          );
          if (controller.signal.aborted) return;
          const filteredSeasons = (response.data.seasons || []).filter(
            (season: TMDBSeason) => season.season_number > 0
          );
          setSeasons(filteredSeasons);
          if (!selectedSeason && filteredSeasons.length > 0) {
            setSelectedSeason(filteredSeasons[0].season_number);
          }
        } catch (err) {
          if (controller.signal.aborted || axios.isCancel(err)) return;
          console.error("Error fetching seasons:", err);
          setError("Failed to load seasons");
        } finally {
          if (!controller.signal.aborted) {
            setIsLoading(false);
          }
        }
      };
      fetchSeasons();

      return () => controller.abort();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [content?.id]);

    // Fetch EZTV torrents (page 1 immediately + background pagination for multi-season shows)
    const loadShowTorrents = useCallback(
      async (imdbId: string, signal: AbortSignal) => {
        const numericImdbId = imdbId.replace(/^tt/i, "");
        if (!numericImdbId) return;

        const cached = eztvShowCache.get(numericImdbId);
        if (cached) {
          torrentsBySeasonRef.current = cached.grouped;
          setTorrentsBySeason(cached.grouped);
          setIsFetchingTorrents(false);
          if (cached.complete) return;
        } else {
          setIsFetchingTorrents(true);
        }

        try {
          const page1Res = await axios.get<EztvResponse>(
            `${EZTV_BASE_URL}/get-torrents?imdb_id=${numericImdbId}&limit=100&page=1`,
            { signal, timeout: 10000 }
          );
          if (signal.aborted) return;

          if (!page1Res.data || typeof page1Res.data !== "object") {
            setIsFetchingTorrents(false);
            return;
          }

          const page1Torrents = Array.isArray(page1Res.data.torrents)
            ? page1Res.data.torrents
            : [];
          const totalCount = page1Res.data.torrents_count || page1Torrents.length;
          let { grouped: merged } = mergeEztvTorrents({}, page1Torrents);
          const totalPages = Math.min(
            EZTV_MAX_BG_PAGES,
            Math.ceil(totalCount / 100)
          );

          torrentsBySeasonRef.current = merged;
          setTorrentsBySeason(merged);
          setIsFetchingTorrents(false);
          if (page1Torrents.length > 0) {
            eztvShowCache.set(numericImdbId, {
              grouped: merged,
              complete: totalPages <= 1,
            });
          }

          // Silently load remaining EZTV pages in the background for multi-season shows
          if (totalPages > 1) {
            let bgChanged = false;
            for (let page = 2; page <= totalPages; page++) {
              if (signal.aborted) return;
              try {
                const res = await axios.get<EztvResponse>(
                  `${EZTV_BASE_URL}/get-torrents?imdb_id=${numericImdbId}&limit=100&page=${page}`,
                  { signal, timeout: 10000 }
                );
                if (signal.aborted) return;
                const more = Array.isArray(res.data?.torrents)
                  ? res.data.torrents
                  : [];
                if (!more.length) break;
                const nextMerge = mergeEztvTorrents(merged, more);
                if (nextMerge.changed) {
                  merged = nextMerge.grouped;
                  bgChanged = true;
                }
              } catch {
                break;
              }
            }
            if (!signal.aborted && bgChanged) {
              torrentsBySeasonRef.current = merged;
              setTorrentsBySeason(merged);
              eztvShowCache.set(numericImdbId, {
                grouped: merged,
                complete: true,
              });
            }
          }
        } catch (err) {
          if (signal.aborted || axios.isCancel(err)) return;
          console.error("Error fetching EZTV show torrents:", err);
          setIsFetchingTorrents(false);
        }
      },
      []
    );

    // Trigger EZTV show fetch once per show (in parallel with TMDB season fetch!)
    useEffect(() => {
      if (!content?.imdb_id) return;
      const controller = new AbortController();
      loadShowTorrents(content.imdb_id, controller.signal);
      return () => controller.abort();
    }, [content?.imdb_id, loadShowTorrents]);

    // Prefetch a season silently (called on tab hover / focus or adjacent season)
    const prefetchSeason = useCallback(
      (seasonNumber: number) => {
        if (!content?.id || seasonNumber <= 0) return;
        const cacheKey = `${content.id}:${seasonNumber}`;
        if (seasonEpisodesCache.has(cacheKey)) return;
        fetchSeasonEpisodesCached(content.id, seasonNumber).catch(() => {
          // Best-effort prefetch
        });
      },
      [content?.id]
    );

    // Fetch TMDB episodes for the selected season (runs in parallel with EZTV)
    useEffect(() => {
      if (!content?.id || !selectedSeason) return;
      let cancelled = false;
      const cacheKey = `${content.id}:${selectedSeason}`;
      const cachedEps = seasonEpisodesCache.get(cacheKey);

      if (cachedEps) {
        setEpisodes(cachedEps);
        setLoadingSeasonNumber(null);
        // Warm next season in the background
        const nextSeason = seasons.find(
          (s) => s.season_number === selectedSeason + 1
        );
        if (nextSeason) prefetchSeason(nextSeason.season_number);
        return;
      }

      setLoadingSeasonNumber(selectedSeason);

      fetchSeasonEpisodesCached(content.id, selectedSeason)
        .then((fetchedEps) => {
          if (cancelled) return;
          setEpisodes(fetchedEps);
          setLoadingSeasonNumber(null);

          // Preload next season silently for instant tab switching
          const nextSeason = seasons.find(
            (s) => s.season_number === selectedSeason + 1
          );
          if (nextSeason) prefetchSeason(nextSeason.season_number);
        })
        .catch((err) => {
          if (cancelled) return;
          console.error(
            `Error fetching episodes for season ${selectedSeason}:`,
            err
          );
          setLoadingSeasonNumber(null);
        });

      return () => {
        cancelled = true;
      };
    }, [content?.id, selectedSeason, seasons, prefetchSeason]);

    const handleWatchEpisode = useCallback(
      (episode: TMDBEpisode) =>
        addToWatchHistory({
          id: content.id,
          title: content.title,
          poster_path: content.poster_path || "",
          media_type: "tv",
          season: episode.season_number,
          episode: episode.episode_number,
        }),
      [content]
    );

    if (error) return <ErrorMessage message={error} />;
    if (isLoading) {
      return (
        <LoadingIndicator
          variant="tv"
          statusText="Loading series seasons"
          rows={4}
        />
      );
    }

    const currentTorrents =
      torrentsBySeason[selectedSeason] || EMPTY_SEASON_TORRENTS;
    const activeSeasonMeta = seasons.find(
      (s) => s.season_number === selectedSeason
    );
    const isSwitchingSeason = loadingSeasonNumber === selectedSeason;

    return (
      <div className="space-y-6">
        {/* Season Selector */}
        <div className="relative z-20" ref={dropdownRef}>
          {/* Mobile Frosted Dropdown */}
          <div className="md:hidden">
            <button
              type="button"
              onClick={() => setIsSeasonDropdownOpen((v) => !v)}
              className="glass-chip w-full flex items-center justify-between gap-2 px-4 py-3 rounded-[18px] text-white"
            >
              <div className="flex items-center gap-2">
                <span className="text-xs uppercase tracking-wider text-neutral-400 font-medium">
                  Season
                </span>
                <span className="text-sm font-semibold text-white">
                  Season {selectedSeason || 1}
                </span>
                {isSwitchingSeason && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-neutral-300" />
                )}
              </div>
              <ChevronDown
                className={`w-4 h-4 text-neutral-300 transition-transform duration-200 ${
                  isSeasonDropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            <AnimatePresence>
              {isSeasonDropdownOpen && (
                <motion.div
                  initial={reduceMotion ? false : { opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
                  className="liquid-glass liquid-glass-strong absolute z-40 w-full mt-2 p-2 rounded-[20px] max-h-[60vh] overflow-y-auto space-y-1 origin-top"
                >
                  {seasons.map((season) => {
                    const active = selectedSeason === season.season_number;
                    const isThisLoading =
                      loadingSeasonNumber === season.season_number;
                    return (
                      <button
                        type="button"
                        key={season.season_number}
                        onClick={() => {
                          setSelectedSeason(season.season_number);
                          setIsSeasonDropdownOpen(false);
                        }}
                        className={`w-full flex items-center justify-between px-4 py-2.5 rounded-[14px] text-sm transition-colors ${
                          active
                            ? "bg-white text-neutral-950 font-semibold"
                            : "text-neutral-200 hover:bg-white/10"
                        }`}
                      >
                        <span>Season {season.season_number}</span>
                        {isThisLoading && (
                          <Loader2 className="w-4 h-4 animate-spin text-neutral-400" />
                        )}
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Desktop Frosted Season Tabs */}
          <div className="hidden md:block">
            <div className="glass-chip relative flex items-center rounded-[20px] p-1.5">
              {showNavigation && (
                <button
                  type="button"
                  onClick={() => scrollSeasons("left")}
                  className="flex items-center justify-center w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white shrink-0 mr-1 transition-colors"
                  aria-label="Scroll seasons left"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              <div
                ref={seasonListRef}
                className="flex flex-nowrap gap-1.5 overflow-x-auto scrollbar-none scroll-smooth flex-1"
              >
                {seasons.map((season) => {
                  const active = selectedSeason === season.season_number;
                  const isThisLoading =
                    loadingSeasonNumber === season.season_number;
                  return (
                    <button
                      type="button"
                      key={season.season_number}
                      aria-current={active}
                      onClick={() => setSelectedSeason(season.season_number)}
                      onMouseEnter={() => prefetchSeason(season.season_number)}
                      onFocus={() => prefetchSeason(season.season_number)}
                      className={`relative flex-shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-medium transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                        active
                          ? "text-white font-semibold"
                          : "text-neutral-400 hover:text-neutral-200"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="tv-season-tab-lens"
                          transition={{
                            type: "spring",
                            stiffness: 500,
                            damping: 36,
                            mass: 0.75,
                          }}
                          className={LIQUID_LENS_CLASS}
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <span>Season {season.season_number}</span>
                        {isThisLoading && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin opacity-80" />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {showNavigation && (
                <button
                  type="button"
                  onClick={() => scrollSeasons("right")}
                  className="flex items-center justify-center w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white shrink-0 ml-1 transition-colors"
                  aria-label="Scroll seasons right"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Season Overview Strip */}
        {activeSeasonMeta &&
          (activeSeasonMeta.overview || activeSeasonMeta.air_date) && (
            <div className="glass-chip flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-[18px]">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-semibold text-white">
                  <span>
                    {activeSeasonMeta.name || `Season ${selectedSeason}`}
                  </span>
                  {activeSeasonMeta.air_date && (
                    <span className="text-xs font-normal text-neutral-400">
                      ({new Date(activeSeasonMeta.air_date).getFullYear()})
                    </span>
                  )}
                  {activeSeasonMeta.episode_count > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[11px] font-medium text-neutral-300">
                      {activeSeasonMeta.episode_count} Episodes
                    </span>
                  )}
                </div>
                {activeSeasonMeta.overview && (
                  <p className="text-xs text-neutral-400 line-clamp-2 leading-relaxed">
                    {activeSeasonMeta.overview}
                  </p>
                )}
              </div>
            </div>
          )}

        {/* Episodes List with Smooth Season Switch */}
        <AnimatePresence mode="wait" initial={false}>
          {isSwitchingSeason ? (
            <motion.div
              key={`season-loading-${selectedSeason}`}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
            >
              <LoadingIndicator
                variant="tv"
                statusText={`Loading Season ${selectedSeason} episodes`}
                subText="Fetching episode metadata and release mirrors in parallel..."
                rows={Math.min(
                  itemsPerPage || 5,
                  activeSeasonMeta?.episode_count || 5
                )}
              />
            </motion.div>
          ) : selectedSeason && episodes.length > 0 ? (
            <motion.div
              key={`season-ready-${selectedSeason}`}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
            >
              <EpisodeList
                episodes={episodes}
                selectedSeason={selectedSeason}
                onWatch={handleWatchEpisode}
                torrents={currentTorrents}
                selectedQuality={selectedQuality}
                setSelectedQuality={setSelectedQuality}
                currentPage={currentPage}
                setCurrentPage={setCurrentPage}
                itemsPerPage={itemsPerPage}
                activeEpisode={activeEpisode}
                showTitle={content.title}
                tmdbId={content?.id?.toString()}
                isFetchingTorrents={isFetchingTorrents}
              />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    );
  }
);

export default TVProcess;
