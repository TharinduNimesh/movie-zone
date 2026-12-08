import React, {
  useState,
  useRef,
  useEffect,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Play,
  Calendar,
  Clock,
  Star,
  ChevronDown,
  Magnet,
  Download,
  Loader2,
  HardDrive,
  Copy,
  Check,
  Share2,
} from "lucide-react";
import { TMDBEpisode } from "@/types/movie";
import { TorrentInfo } from "@/types/torrent";
import { useVideoModal } from "@/context/VideoModalContext";
import {
  formatTorrentQuality,
  getTorrentHealth,
  downloadTorrentFile,
  triggerMagnetOpen,
  resolveMagnetUri,
} from "@/utils/torrentUtils";
import { isLowRamOrReducedMotion } from "../../utils/downloadCache";
import { preconnectOrigin } from "../../utils/streamPreconnect";
import { getStreamSources, STREAM_SERVERS } from "../../utils/streamSources";
import { shareLink } from "../../utils/share";
import toast from "react-hot-toast";

interface EpisodeItemProps {
  episode: TMDBEpisode;
  /** The last episode played, or the one a shared link points to. */
  isActive: boolean;
  showTitle: string;
  onWatch: () => void;
  torrents?: TorrentInfo[];
  selectedQuality: string;
  tmdbId?: string;
  isLoadingTorrents?: boolean;
}

const formatDate = (dateStr?: string) => {
  if (!dateStr) return "TBA";
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return "TBA";
  return parsed.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const EpisodeItem: React.FC<EpisodeItemProps> = ({
  episode,
  isActive,
  showTitle,
  onWatch,
  torrents = [],
  tmdbId,
  isLoadingTorrents = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [showSourceDropdown, setShowSourceDropdown] = useState(false);
  const [thumbLoaded, setThumbLoaded] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const sourceRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const { openModal } = useVideoModal();
  const reduceMotion = isLowRamOrReducedMotion();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (sourceRef.current && !sourceRef.current.contains(target)) {
        setShowSourceDropdown(false);
      }
    };
    if (showSourceDropdown) {
      document.addEventListener("mousedown", handleOutside);
    }
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [showSourceDropdown]);

  const warmPrimaryStream = () => preconnectOrigin(STREAM_SERVERS[0].baseUrl);

  const handlePlayClick = (sourceType?: string) => {
    if (!tmdbId) return;
    const allSources = getStreamSources(tmdbId, {
      season: episode.season_number,
      episode: episode.episode_number,
    });

    const chosen =
      allSources.find((src) => src.key === sourceType) || allSources[0];
    const sLabel = String(episode.season_number).padStart(2, "0");
    const eLabel = String(episode.episode_number).padStart(2, "0");

    openModal(chosen.url, {
      title: `S${sLabel}E${eLabel}${episode.name ? ` · ${episode.name}` : ""}`,
      sources: allSources,
      activeSourceKey: chosen.key,
      kind: "stream",
      mediaMeta: {
        tmdbId,
        title: showTitle || undefined,
        type: "tv",
        season: episode.season_number,
        episode: episode.episode_number,
      },
    });
    toast.success(`Playing Episode ${episode.episode_number}`);
    onWatch();
  };

  const handleShare = () =>
    shareLink(
      `${showTitle} S${episode.season_number} E${episode.episode_number}`,
      `/info/tv/${tmdbId}?season=${episode.season_number}&episode=${episode.episode_number}`
    );

  const handleCopyMagnet = async (magnet: string, key: string) => {
    if (!magnet) return;
    try {
      await navigator.clipboard.writeText(magnet);
      setCopiedKey(key);
      toast.success("Magnet link copied to clipboard");
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      toast.error("Couldn't copy magnet link");
    }
  };

  const handleEpisodeTorrentDownload = async (
    torrent: TorrentInfo,
    key: string
  ) => {
    setDownloadingKey(key);
    try {
      const epLabel = `S${String(episode.season_number).padStart(2, "0")}E${String(
        episode.episode_number
      ).padStart(2, "0")}`;
      const res = await downloadTorrentFile(
        torrent,
        `${showTitle || "Series"} ${epLabel}`
      );
      if (res.ok) {
        toast.success(`Downloading ${torrent.quality || "HD"} .torrent file`);
      } else if (res.fallbackMagnetCopied) {
        toast.success(
          ".torrent not cached — magnet link copied! Paste in your torrent app.",
          { duration: 4500 }
        );
      } else {
        toast.error("Could not download .torrent file");
      }
    } finally {
      setDownloadingKey((prev) => (prev === key ? null : prev));
    }
  };

  const handleEpisodeMagnetOpen = async (torrent: TorrentInfo) => {
    const epLabel = `S${String(episode.season_number).padStart(2, "0")}E${String(
      episode.episode_number
    ).padStart(2, "0")}`;
    const { opened, copied } = await triggerMagnetOpen(
      torrent,
      `${showTitle || "Series"} ${epLabel}`
    );
    if (!opened && !copied) {
      toast.error("Magnet link is unavailable");
      return;
    }
    toast.success(
      copied
        ? "Opening torrent app... (Magnet link also copied!)"
        : "Opening torrent app...",
      { duration: 4000 }
    );
  };

  const epNum = String(episode.episode_number).padStart(2, "0");

  return (
    <div
      className={`glass-chip group relative flex flex-col p-4 sm:p-5 rounded-[22px] hover:border-white/25 transition-colors duration-200 ${
        isActive ? "ring-1 ring-white/50" : ""
      } ${
        showSourceDropdown ? "z-[50]" : ""
      }`}
    >
      {/* Episode Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          {episode.still_path ? (
            <button
              type="button"
              onClick={() => handlePlayClick()}
              className="group/thumb relative shrink-0 w-28 sm:w-32 aspect-video rounded-[14px] overflow-hidden bg-white/[0.06] border border-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              title={`Watch Episode ${episode.episode_number}`}
            >
              {!thumbLoaded && (
                <div className="absolute inset-0 skeleton-shimmer" />
              )}
              <img
                src={`https://image.tmdb.org/t/p/w300${episode.still_path}`}
                alt={episode.name}
                loading="lazy"
                decoding="async"
                onLoad={() => setThumbLoaded(true)}
                className={`w-full h-full object-cover transition-all duration-300 group-hover/thumb:scale-105 ${
                  thumbLoaded ? "opacity-100" : "opacity-0"
                }`}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
              <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded-md bg-black/65 border border-white/15 text-[10px] font-semibold text-white">
                EP {epNum}
              </span>
              <span className="absolute inset-0 flex items-center justify-center opacity-85 group-hover/thumb:opacity-100 transition-opacity">
                <span className="flex items-center justify-center w-8 h-8 rounded-full bg-black/50 border border-white/30 text-white shadow-lg group-hover/thumb:scale-110 transition-transform">
                  <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                </span>
              </span>
            </button>
          ) : (
            <div className="shrink-0 flex flex-col items-center justify-center w-12 h-12 rounded-[16px] bg-white/[0.06] border border-white/15">
              <span className="text-[10px] uppercase tracking-wider text-neutral-400 leading-none">
                EP
              </span>
              <span className="text-base font-bold text-white leading-tight mt-0.5">
                {epNum}
              </span>
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h3 className="text-sm sm:text-base font-semibold text-white line-clamp-1">
              {episode.name}
            </h3>

            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 mt-1 text-xs text-neutral-400">
              {episode.vote_average > 0 && (
                <span className="inline-flex items-center gap-1 text-neutral-200 font-medium">
                  <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                  {episode.vote_average.toFixed(1)}
                </span>
              )}

              {!!episode.runtime && episode.runtime > 0 && (
                <span className="inline-flex items-center gap-1 text-neutral-300">
                  <Clock className="w-3.5 h-3.5 text-neutral-400" />
                  {episode.runtime}m
                </span>
              )}

              <span className="inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-neutral-400" />
                {formatDate(episode.air_date)}
              </span>

              {isLoadingTorrents ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white/[0.06] text-neutral-300">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Checking links...</span>
                </span>
              ) : torrents.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-medium">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {torrents.length}{" "}
                  {torrents.length === 1 ? "download" : "downloads"} ready
                </span>
              ) : (
                <span className="text-neutral-500">Stream only</span>
              )}
            </div>
          </div>
        </div>

        {/* Episode Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Unified Watch Split Pill */}
          <div className="relative" ref={sourceRef}>
            <div className="btn-primary inline-flex h-9 items-center p-0 gap-0">
              <button
                type="button"
                onClick={() => handlePlayClick()}
                onMouseEnter={warmPrimaryStream}
                onFocus={warmPrimaryStream}
                className="flex h-full items-center gap-1.5 pl-3.5 pr-3 text-neutral-950 text-xs sm:text-sm font-semibold rounded-l-full hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-black/35"
              >
                <Play className="w-3.5 h-3.5 fill-neutral-950" />
                <span>Watch</span>
              </button>
              <span className="h-4 w-px bg-black/15" />
              <button
                type="button"
                onClick={() => setShowSourceDropdown((v) => !v)}
                className="flex h-full items-center justify-center pl-2.5 pr-3 rounded-r-full hover:opacity-75 focus:outline-none focus-visible:ring-2 focus-visible:ring-black/35"
                aria-label="Choose streaming server"
                title="Choose streaming server"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    showSourceDropdown ? "rotate-180" : ""
                  }`}
                />
              </button>
            </div>

            <AnimatePresence>
              {showSourceDropdown && (
                <motion.div
                  initial={reduceMotion ? false : { opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
                  className="liquid-glass liquid-glass-strong absolute top-full left-0 z-[60] mt-2 w-[min(13rem,calc(100vw-1.5rem))] p-1.5 rounded-[20px] origin-top-left sm:left-auto sm:right-0 sm:w-52 sm:origin-top-right"
                >
                  <div className="text-[10px] text-white/45 px-2.5 py-1.5 font-semibold uppercase tracking-wider">
                    Select Server
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handlePlayClick();
                      setShowSourceDropdown(false);
                    }}
                    className="w-full flex items-center justify-between gap-2 text-left px-2.5 py-2 rounded-[12px] text-xs sm:text-sm text-white font-medium hover:bg-white/10 transition-colors"
                  >
                    <span>Direct</span>
                    <span className="rounded-full bg-emerald-400/15 border border-emerald-400/30 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">
                      Ad-free
                    </span>
                  </button>
                  {STREAM_SERVERS.map((src) => (
                    <button
                      type="button"
                      key={src.key}
                      onClick={() => {
                        handlePlayClick(src.key);
                        setShowSourceDropdown(false);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-[12px] text-xs sm:text-sm text-neutral-200 hover:bg-white/10 hover:text-white transition-colors"
                    >
                      {src.name}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Expand Downloads & Summary */}
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            aria-expanded={isExpanded}
            className="btn-glass h-9 px-3.5 text-xs sm:text-sm"
          >
            <Download className="w-3.5 h-3.5" />
            <span>
              {torrents.length > 0
                ? `Downloads (${torrents.length})`
                : "Details"}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                isExpanded ? "rotate-180" : ""
              }`}
            />
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="btn-glass hidden h-9 w-9 p-0 sm:inline-flex"
            aria-label={`Share episode ${episode.episode_number}`}
            title="Share episode"
          >
            <Share2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Zero-reflow Expanded Overview + Download Cards */}
      {isExpanded && (
        <div
          className="mt-4 pt-4 border-t border-white/10 space-y-4 animate-[fadeIn_0.16s_ease-out]"
          style={{ contain: "layout style" }}
        >
          {episode.overview ? (
            <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
              {episode.overview}
            </p>
          ) : (
            <p className="text-xs sm:text-sm text-neutral-500 italic">
              No episode summary available yet.
            </p>
          )}

          {/* The button row above has no room for this on phones */}
          <button
            type="button"
            onClick={handleShare}
            className="glass-chip inline-flex items-center gap-2 rounded-full h-9 px-3.5 text-xs font-medium text-white hover:bg-white/10 transition-colors sm:hidden"
          >
            <Share2 className="w-3.5 h-3.5" />
            Share episode
          </button>

          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Episode Downloads
            </h4>

            {isLoadingTorrents ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-[16px] bg-white/[0.03] border border-white/10 text-neutral-300 text-xs sm:text-sm">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Searching for available download links...</span>
                </div>
                <div className="h-14 rounded-[16px] skeleton-shimmer" />
              </div>
            ) : torrents.length === 0 ? (
              <div className="p-4 rounded-[16px] bg-white/[0.03] border border-white/10 text-xs sm:text-sm text-neutral-400">
                No download links found for this quality yet. You can still
                stream this episode using the <strong>Watch</strong> button
                above.
              </div>
            ) : (
              <div className="space-y-2">
                {torrents.map((torrent, index) => {
                  const seeds = Number(torrent.seeds) || 0;
                  const health = getTorrentHealth(seeds);
                  const qualityLabel = formatTorrentQuality(torrent.quality);
                  const itemKey = `${torrent.hash || index}`;
                  const isCopied = copiedKey === itemKey;

                  return (
                    <div
                      key={itemKey}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-[16px] bg-white/[0.04] border border-white/10 hover:border-white/20 transition-colors"
                    >
                      <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
                        <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/20 text-white font-semibold">
                          {qualityLabel}
                        </span>

                        <span className="inline-flex items-center gap-1.5 text-neutral-300">
                          <HardDrive className="w-3.5 h-3.5 text-neutral-400" />
                          {torrent.size}
                        </span>

                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`h-2 w-2 rounded-full ${health.dotClass}`}
                          />
                          <span
                            className={`font-medium ${health.textClass}`}
                          >
                            {health.label}
                          </span>
                          <span className="text-neutral-400 text-xs">
                            ({seeds} seeds)
                          </span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        {(torrent.download_url || torrent.hash || torrent.infoHash) && (
                          <button
                            type="button"
                            disabled={downloadingKey === itemKey}
                            onClick={() =>
                              handleEpisodeTorrentDownload(torrent, itemKey)
                            }
                            className="glass-chip inline-flex items-center justify-center gap-2 rounded-full font-semibold text-white hover:bg-white/15 active:scale-[0.97] transition-all flex-1 sm:flex-initial px-3.5 py-2 text-xs sm:text-sm disabled:opacity-70"
                          >
                            {downloadingKey === itemKey ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {downloadingKey === itemKey
                                ? "Saving..."
                                : ".torrent"}
                            </span>
                          </button>
                        )}
                        {(torrent.magnetLink || torrent.hash || torrent.infoHash) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleEpisodeMagnetOpen(torrent)}
                              className="btn-primary flex-1 sm:flex-initial px-4 py-2 text-xs sm:text-sm"
                            >
                              <Magnet className="w-3.5 h-3.5" />
                              <span>Magnet Link</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyMagnet(
                                  resolveMagnetUri(torrent, showTitle),
                                  itemKey
                                )
                              }
                              className="glass-chip inline-flex items-center justify-center rounded-full hover:bg-white/15 active:scale-[0.95] transition-all h-9 w-9 p-0 shrink-0"
                              aria-label="Copy magnet link"
                              title={
                                isCopied ? "Copied!" : "Copy magnet link"
                              }
                            >
                              {isCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5 text-neutral-300" />
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default React.memo(EpisodeItem);
