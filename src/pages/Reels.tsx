import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Film,
  Maximize2,
  Play,
  RefreshCw,
  Share2,
  Volume2,
  VolumeX,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  ClipCategory,
  ClipFeedType,
  ClipItem,
  DirectVideoInfo,
  clearClipsCache,
  fetchReelsFeed,
  resolveDirectVideo,
} from "../utils/clipsApi";
import { useVideoModal } from "../context/VideoModalContext";
import { shareLink } from "../utils/share";

type CategoryFilter = "short" | "all";

const CATEGORY_BADGE_STYLES: Record<ClipCategory, string> = {
  Clip: "bg-fuchsia-500/25 border-fuchsia-400/40 text-fuchsia-100",
  Teaser: "bg-sky-500/25 border-sky-400/40 text-sky-100",
  Featurette: "bg-amber-500/25 border-amber-400/40 text-amber-100",
  Trailer: "bg-white/15 border-white/25 text-white",
};

function formatDuration(sec?: number): string | null {
  if (!sec || sec <= 0) return null;
  const mins = Math.floor(sec / 60);
  const rem = Math.floor(sec % 60);
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function formatViews(views?: number): string | null {
  if (!views || views <= 0) return null;
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1)}M`;
  if (views >= 1_000) return `${(views / 1_000).toFixed(1)}K`;
  return String(views);
}

function buildShortsEmbedUrl(youtubeId: string, muted: boolean): string {
  const params = new URLSearchParams({
    autoplay: "1",
    mute: muted ? "1" : "0",
    rel: "0",
    modestbranding: "1",
    playsinline: "1",
    controls: "1",
    loop: "1",
    playlist: youtubeId,
  });
  return `https://www.youtube.com/embed/${youtubeId}?${params.toString()}`;
}

function NativeReelVideo({
  src,
  poster,
  muted,
  onFallback,
}: {
  src: string;
  poster: string;
  muted: boolean;
  onFallback: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = muted;
  }, [muted]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setIsPaused(false);
    } else {
      v.pause();
      setIsPaused(true);
    }
  };

  return (
    <div
      className="relative h-full w-full cursor-pointer select-none"
      onClick={togglePlay}
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        autoPlay
        loop
        playsInline
        muted={muted}
        preload="auto"
        onPlay={() => setIsPaused(false)}
        onPause={() => setIsPaused(true)}
        onError={onFallback}
        className="h-full w-full object-contain bg-black"
      />
      {isPaused && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 backdrop-blur-md border border-white/35 text-white shadow-xl">
            <Play className="h-7 w-7 fill-white ml-0.5" />
          </span>
        </span>
      )}
    </div>
  );
}

function Reels() {
  const navigate = useNavigate();
  const { openModal } = useVideoModal();

  const [feed, setFeed] = useState<ClipFeedType>("trending");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("short");
  const [clips, setClips] = useState<ClipItem[]>([]);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  // undefined = still resolving, null = unavailable/failed (use YT fallback), object = native MP4 ready
  const [directVideos, setDirectVideos] = useState<
    Record<string, DirectVideoInfo | null>
  >({});

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    document.title = "Reels - MovieZone";
  }, []);

  // Lock outer body scroll while in full-viewport Reels mode
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Initial feed fetch
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setPage(1);
    setActiveIndex(0);

    fetchReelsFeed({ feed, page: 1, limit: 25, signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted) return;
        setClips(items);
        setHasMore(items.length >= 10);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        console.error("Error loading reels:", err);
        setClips([]);
        setLoading(false);
      });

    return () => controller.abort();
  }, [feed, refreshNonce]);

  const filteredClips = useMemo(() => {
    if (categoryFilter === "all") return clips;
    const shortOnly = clips.filter((c) => c.category !== "Trailer");
    return shortOnly.length > 0 ? shortOnly : clips;
  }, [clips, categoryFilter]);

  // Reset scroll to first reel when switching feed/filter
  useEffect(() => {
    setActiveIndex(0);
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = 0;
    }
  }, [feed, categoryFilter]);

  // Resolve direct MP4 for active reel + prefetch next reel in background
  useEffect(() => {
    const targets = [filteredClips[activeIndex], filteredClips[activeIndex + 1]].filter(
      (c): c is ClipItem => Boolean(c)
    );
    if (targets.length === 0) return;

    const controller = new AbortController();

    for (const clip of targets) {
      if (clip.id in directVideos) continue;
      if (!clip.imdbId) {
        setDirectVideos((prev) =>
          clip.id in prev ? prev : { ...prev, [clip.id]: null }
        );
        continue;
      }

      resolveDirectVideo(clip.imdbId, controller.signal).then((info) => {
        if (controller.signal.aborted) return;
        setDirectVideos((prev) =>
          clip.id in prev ? prev : { ...prev, [clip.id]: info }
        );
      });
    }

    return () => controller.abort();
  }, [activeIndex, filteredClips, directVideos]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const more = await fetchReelsFeed({ feed, page: nextPage, limit: 25 });
      setClips((prev) => {
        const seen = new Set(prev.map((c) => c.youtubeId));
        const unique = more.filter((c) => !seen.has(c.youtubeId));
        if (unique.length === 0) setHasMore(false);
        return [...prev, ...unique];
      });
      setPage(nextPage);
    } catch {
      // Silently ignore background infinite-scroll fetch failure
    } finally {
      setLoadingMore(false);
    }
  }, [feed, hasMore, loadingMore, page]);

  // Auto-prefetch next page when approaching the end
  useEffect(() => {
    if (
      hasMore &&
      !loadingMore &&
      filteredClips.length > 0 &&
      activeIndex >= filteredClips.length - 3
    ) {
      handleLoadMore();
    }
  }, [activeIndex, filteredClips.length, hasMore, loadingMore, handleLoadMore]);

  // Track active centered slide via IntersectionObserver (mounts only 1 player at a time)
  useEffect(() => {
    if (filteredClips.length === 0) return;
    const container = scrollerRef.current;
    if (!container || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number((entry.target as HTMLElement).dataset.reelIndex);
            if (!Number.isNaN(idx)) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx >= 0) {
          setActiveIndex(bestIdx);
        }
      },
      { root: container, threshold: [0.6, 0.85] }
    );

    slideRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [filteredClips]);

  const scrollToReel = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(
        0,
        Math.min(filteredClips.length - 1, nextIndex)
      );
      setActiveIndex(clamped);
      slideRefs.current[clamped]?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    },
    [filteredClips.length]
  );

  // Keyboard shortcuts: ArrowUp / ArrowDown to swipe, M to mute/unmute
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        scrollToReel(activeIndex + 1);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        scrollToReel(activeIndex - 1);
      } else if (e.key.toLowerCase() === "m") {
        setMuted((m) => !m);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, scrollToReel]);

  const handleRefresh = useCallback(() => {
    clearClipsCache();
    setRefreshNonce((n) => n + 1);
    toast.success("Refreshing reels");
  }, []);

  const handleOpenTheater = useCallback(
    (clip: ClipItem) => {
      openModal(`https://www.youtube.com/embed/${clip.youtubeId}`, {
        title: `${clip.title} · ${clip.category}`,
        kind: "trailer",
      });
    },
    [openModal]
  );

  const handleOpenDetails = useCallback(
    (clip: ClipItem) => {
      if (clip.tmdbId) {
        navigate(`/info/${clip.mediaType}/${clip.tmdbId}`);
      } else {
        handleOpenTheater(clip);
      }
    },
    [navigate, handleOpenTheater]
  );

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-ink-950/95 pt-0 pb-0 lg:pt-[68px] lg:pb-4">
      {/* Floating TikTok / YT Shorts Top Bar (Back on mobile + For You | Latest + Short Filter) */}
      <div className="pointer-events-none fixed top-3 lg:top-[74px] inset-x-0 z-30 flex items-center justify-center px-3">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
          aria-label="Back"
          className="pointer-events-auto lg:hidden absolute left-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 backdrop-blur-xl border border-white/15 text-white shadow-[0_8px_24px_rgba(0,0,0,0.65)] active:scale-90 transition-transform"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>

        <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-black/55 backdrop-blur-xl border border-white/15 p-1 shadow-[0_12px_32px_rgba(0,0,0,0.65)]">
          {(["trending", "latest"] as const).map((tab) => {
            const active = feed === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFeed(tab)}
                className={`rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-white text-neutral-950"
                    : "text-white/75 hover:text-white"
                }`}
              >
                {tab === "trending" ? "For You" : "Latest"}
              </button>
            );
          })}

          <span className="mx-0.5 h-3.5 w-px bg-white/15" />

          <button
            type="button"
            onClick={() =>
              setCategoryFilter((c) => (c === "short" ? "all" : "short"))
            }
            className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
              categoryFilter === "short"
                ? "bg-fuchsia-500/25 text-fuchsia-200 border border-fuchsia-400/35"
                : "text-white/70 hover:text-white"
            }`}
            title="Toggle short clips & teasers only"
          >
            {categoryFilter === "short" ? "Shorts Only" : "All Clips"}
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            aria-label="Refresh reels"
            className="flex h-7 w-7 items-center justify-center rounded-full text-white/75 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Main Vertical Scroll-Snap Stage */}
      {loading ? (
        <div className="h-full w-full max-w-[440px] sm:py-3 flex items-center justify-center">
          <div className="h-full w-full sm:rounded-[30px] bg-white/[0.04] border border-white/10 animate-pulse flex flex-col items-center justify-center gap-3">
            <div className="h-10 w-10 rounded-full border-2 border-white/20 border-t-white animate-spin" />
            <span className="text-xs text-neutral-400">Loading reels…</span>
          </div>
        </div>
      ) : filteredClips.length === 0 ? (
        <div className="glass-chip rounded-[28px] p-8 text-center max-w-sm mx-4 space-y-3">
          <p className="text-base font-semibold text-white">No reels found</p>
          <p className="text-xs text-neutral-400">
            Try switching to All Clips or refreshing the feed.
          </p>
          <button
            type="button"
            onClick={() => {
              setCategoryFilter("all");
              handleRefresh();
            }}
            className="btn-primary px-5 py-2 text-xs"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="relative h-full w-full flex items-center justify-center">
          <div
            ref={scrollerRef}
            className="h-full w-full max-w-[460px] overflow-y-auto snap-y snap-mandatory hide-scrollbar sm:px-3"
          >
            {filteredClips.map((clip, idx) => {
              const isActive = idx === activeIndex;
              const duration = formatDuration(clip.durationSec);
              const views = formatViews(clip.views);
              const resolvedDirect = directVideos[clip.id];
              const isResolvingDirect = isActive && !(clip.id in directVideos);
              const hasDirectMp4 = Boolean(resolvedDirect?.url);

              return (
                <div
                  key={clip.id}
                  ref={(el) => {
                    slideRefs.current[idx] = el;
                  }}
                  data-reel-index={idx}
                  className="snap-start snap-always h-full w-full sm:py-2 flex items-center justify-center"
                >
                  {/* 9:16 TikTok / Shorts Phone-Style Stage */}
                  <div className="relative h-full w-full overflow-hidden sm:rounded-[30px] bg-black border-y sm:border border-white/15 shadow-[0_28px_80px_-16px_rgba(0,0,0,0.95)] flex items-center justify-center">
                    {/* Ambient Blurred Poster Glow */}
                    <img
                      src={clip.thumbnail}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      decoding="async"
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover scale-125 blur-2xl opacity-45"
                    />
                    <div className="pointer-events-none absolute inset-0 bg-black/45" />

                    {/* Centered Cinematic Video Layer (Native MP4 preferred -> YouTube fallback) */}
                    <div className="relative z-10 w-full aspect-video bg-black shadow-[0_20px_60px_rgba(0,0,0,0.85)]">
                      {isActive ? (
                        isResolvingDirect ? (
                          <div className="relative h-full w-full">
                            <img
                              src={clip.thumbnail}
                              alt={clip.title}
                              className="h-full w-full object-cover opacity-75"
                            />
                            <span className="absolute inset-0 flex items-center justify-center">
                              <span className="h-9 w-9 rounded-full border-2 border-white/25 border-t-white animate-spin" />
                            </span>
                          </div>
                        ) : hasDirectMp4 && resolvedDirect ? (
                          <NativeReelVideo
                            src={resolvedDirect.url}
                            poster={clip.thumbnail}
                            muted={muted}
                            onFallback={() =>
                              setDirectVideos((prev) => ({
                                ...prev,
                                [clip.id]: null,
                              }))
                            }
                          />
                        ) : (
                          <iframe
                            key={`${clip.youtubeId}-${muted ? "m" : "u"}`}
                            src={buildShortsEmbedUrl(clip.youtubeId, muted)}
                            title={clip.title}
                            className="h-full w-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                            allowFullScreen
                            referrerPolicy="origin"
                          />
                        )
                      ) : (
                        <button
                          type="button"
                          onClick={() => scrollToReel(idx)}
                          className="relative h-full w-full"
                        >
                          <img
                            src={clip.thumbnail}
                            alt={clip.title}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 border border-white/35 text-white">
                              <Play className="h-6 w-6 fill-white ml-0.5" />
                            </span>
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Bottom Scrim for Overlay Text */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-56 bg-gradient-to-t from-black/95 via-black/55 to-transparent" />

                    {/* Bottom-Left Overlay: Category, Title & Watch Full CTA */}
                    <div className="absolute left-4 right-20 bottom-5 z-30 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider backdrop-blur-md ${CATEGORY_BADGE_STYLES[clip.category]}`}
                        >
                          {clip.category}
                        </span>
                        {hasDirectMp4 && (
                          <span className="inline-flex items-center rounded-full bg-emerald-500/20 border border-emerald-400/35 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                            HD Direct
                          </span>
                        )}
                        {duration && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-black/55 border border-white/15 px-2 py-0.5 text-[10px] font-medium text-white/90 tabular-nums">
                            <Clock className="w-2.5 h-2.5" />
                            {duration}
                          </span>
                        )}
                        {views && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-black/55 border border-white/15 px-2 py-0.5 text-[10px] font-medium text-white/90">
                            <Eye className="w-2.5 h-2.5" />
                            {views}
                          </span>
                        )}
                      </div>

                      <h2 className="font-display text-base sm:text-lg font-bold text-white leading-snug line-clamp-2 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
                        {clip.title}
                      </h2>

                      {clip.tmdbId && (
                        <button
                          type="button"
                          onClick={() => handleOpenDetails(clip)}
                          className="btn-primary h-9 px-4 text-xs shadow-lg"
                        >
                          <Play className="w-3.5 h-3.5 fill-neutral-950" />
                          <span>Watch Full Movie</span>
                        </button>
                      )}
                    </div>

                    {/* Right-Side Vertical Action Rail */}
                    <div className="absolute right-3 bottom-5 z-30 flex flex-col items-center gap-3.5">
                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        aria-label={muted ? "Unmute" : "Mute"}
                        className="flex flex-col items-center gap-1 group"
                      >
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-white group-hover:bg-white/20 group-active:scale-90 transition-all">
                          {muted ? (
                            <VolumeX className="w-5 h-5" />
                          ) : (
                            <Volume2 className="w-5 h-5" />
                          )}
                        </span>
                        <span className="text-[10px] font-medium text-white/85 drop-shadow">
                          {muted ? "Muted" : "Sound"}
                        </span>
                      </button>

                      {clip.tmdbId && (
                        <button
                          type="button"
                          onClick={() => handleOpenDetails(clip)}
                          aria-label="Open movie details"
                          className="flex flex-col items-center gap-1 group"
                        >
                          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-white group-hover:bg-white/20 group-active:scale-90 transition-all">
                            <Film className="w-5 h-5" />
                          </span>
                          <span className="text-[10px] font-medium text-white/85 drop-shadow">
                            Details
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenTheater(clip)}
                        aria-label="Theater view"
                        className="flex flex-col items-center gap-1 group"
                      >
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-white group-hover:bg-white/20 group-active:scale-90 transition-all">
                          <Maximize2 className="w-4 h-4" />
                        </span>
                        <span className="text-[10px] font-medium text-white/85 drop-shadow">
                          Expand
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          shareLink(
                            clip.title,
                            clip.tmdbId
                              ? `/info/${clip.mediaType}/${clip.tmdbId}`
                              : "/reels"
                          )
                        }
                        aria-label="Share clip"
                        className="flex flex-col items-center gap-1 group"
                      >
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-white group-hover:bg-white/20 group-active:scale-90 transition-all">
                          <Share2 className="w-4 h-4" />
                        </span>
                        <span className="text-[10px] font-medium text-white/85 drop-shadow">
                          Share
                        </span>
                      </button>

                      <span className="rounded-full bg-black/60 border border-white/15 px-2 py-0.5 text-[10px] font-semibold text-white/80 tabular-nums">
                        {idx + 1}/{filteredClips.length}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop YT Shorts Up / Down Controls */}
          <div className="hidden md:flex flex-col items-center gap-3 absolute right-6 lg:right-10 top-1/2 -translate-y-1/2 z-30">
            <button
              type="button"
              onClick={() => scrollToReel(activeIndex - 1)}
              disabled={activeIndex <= 0}
              aria-label="Previous reel"
              className="liquid-glass liquid-refract-orb flex h-12 w-12 items-center justify-center rounded-full text-white disabled:opacity-30 transition-transform hover:scale-105 active:scale-95"
            >
              <ChevronUp className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => scrollToReel(activeIndex + 1)}
              disabled={activeIndex >= filteredClips.length - 1}
              aria-label="Next reel"
              className="liquid-glass liquid-refract-orb flex h-12 w-12 items-center justify-center rounded-full text-white disabled:opacity-30 transition-transform hover:scale-105 active:scale-95"
            >
              <ChevronDown className="w-6 h-6" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default Reels;
