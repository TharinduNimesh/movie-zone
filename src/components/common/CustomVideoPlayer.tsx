import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Captions,
  FastForward,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import type Hls from "hls.js";
import type { SubtitleTrack } from "../../utils/streamAggregator";

interface QualityLevel {
  index: number; // -1 for Auto
  label: string;
}

type SubtitleSize = "sm" | "md" | "lg";
type SubtitleBgOpacity = "0" | "0.5" | "0.85";

interface SubtitlePrefs {
  size: SubtitleSize;
  bgOpacity: SubtitleBgOpacity;
}

export interface ExternalQualitySource {
  key: string;
  label: string;
  quality?: string;
  streamType?: "hls" | "mp4";
}

export interface CustomVideoPlayerProps {
  src: string;
  streamType?: "hls" | "mp4";
  subtitles?: SubtitleTrack[];
  /** Optional direct quality variants (e.g., 2160p / 1080p / 480p MP4 sources) selectable inside the player */
  qualitySources?: ExternalQualitySource[];
  activeQualitySourceKey?: string;
  onSelectQualitySource?: (key: string) => void;
  isLive?: boolean;
  /** Unique key for localStorage resume-from-last-timestamp (e.g. "movie:969681") */
  mediaKey?: string;
  /** Optional intro range in seconds to show a "Skip Intro" overlay button */
  introRange?: { start: number; end: number };
  /** Optional hook to advance to the next episode */
  onNextEpisode?: () => void;
  nextEpisodeLabel?: string;
  onReady?: () => void;
  onFatalError?: (message: string) => void;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PROGRESS_STORAGE_KEY = "mz:playback_progress:v1";
const SUBTITLE_PREFS_KEY = "mz:subtitle_prefs:v1";
const MAX_PROGRESS_ENTRIES = 100;

const SUBTITLE_FONT_SIZES: Record<SubtitleSize, string> = {
  sm: "0.95rem",
  md: "1.18rem",
  lg: "1.45rem",
};

function readSavedProgress(mediaKey?: string): number {
  if (!mediaKey || typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, { t: number; ts: number }>;
    const entry = map[mediaKey];
    return entry && typeof entry.t === "number" && entry.t > 10 ? entry.t : 0;
  } catch {
    return 0;
  }
}

function writeSavedProgress(mediaKey: string, seconds: number, duration: number): void {
  if (!mediaKey || typeof window === "undefined" || !Number.isFinite(seconds)) return;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    const map: Record<string, { t: number; ts: number }> = raw ? JSON.parse(raw) : {};

    // Clear if finished (> 95% watched) or barely started (< 10s)
    if (seconds < 10 || (duration > 0 && seconds / duration > 0.95)) {
      delete map[mediaKey];
    } else {
      map[mediaKey] = { t: Math.floor(seconds), ts: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > MAX_PROGRESS_ENTRIES) {
        keys
          .sort((a, b) => (map[a]?.ts || 0) - (map[b]?.ts || 0))
          .slice(0, keys.length - MAX_PROGRESS_ENTRIES)
          .forEach((k) => delete map[k]);
      }
    }
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function readSubtitlePrefs(): SubtitlePrefs {
  if (typeof window === "undefined") return { size: "md", bgOpacity: "0.5" };
  try {
    const raw = window.localStorage.getItem(SUBTITLE_PREFS_KEY);
    if (!raw) return { size: "md", bgOpacity: "0.5" };
    const parsed = JSON.parse(raw) as Partial<SubtitlePrefs>;
    return {
      size: parsed.size === "sm" || parsed.size === "lg" ? parsed.size : "md",
      bgOpacity:
        parsed.bgOpacity === "0" || parsed.bgOpacity === "0.85"
          ? parsed.bgOpacity
          : "0.5",
    };
  } catch {
    return { size: "md", bgOpacity: "0.5" };
  }
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export const CustomVideoPlayer: React.FC<CustomVideoPlayerProps> = ({
  src,
  streamType,
  subtitles = [],
  qualitySources = [],
  activeQualitySourceKey,
  onSelectQualitySource,
  isLive = false,
  mediaKey,
  introRange,
  onNextEpisode,
  nextEpisodeLabel = "Next Episode",
  onReady,
  onFatalError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const lastSavedAtRef = useRef<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [resumedLabel, setResumedLabel] = useState<string | null>(null);

  const [qualityLevels, setQualityLevels] = useState<QualityLevel[]>([
    { index: -1, label: "Auto" },
  ]);
  const [activeQuality, setActiveQuality] = useState<number>(-1);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [activeSubIndex, setActiveSubIndex] = useState<number>(-1);
  const [subPrefs, setSubPrefs] = useState<SubtitlePrefs>(() =>
    readSubtitlePrefs()
  );
  const [openMenu, setOpenMenu] = useState<"quality" | "speed" | "subs" | null>(
    null
  );

  const hasExternalQualities =
    qualitySources.length > 1 && Boolean(onSelectQualitySource);
  const showQualityMenu = hasExternalQualities || qualityLevels.length > 1;

  const activeQualityBadge = (() => {
    if (hasExternalQualities) {
      const current = qualitySources.find((q) => q.key === activeQualitySourceKey);
      return current?.quality || current?.label || "HD";
    }
    const lvl = qualityLevels.find((l) => l.index === activeQuality);
    return lvl?.label || "Auto";
  })();

  const handleSelectExternalQuality = (key: string) => {
    if (!onSelectQualitySource || key === activeQualitySourceKey) {
      setOpenMenu(null);
      return;
    }
    // Save current timestamp so switching quality resumes seamlessly
    if (mediaKey && !isLive && videoRef.current) {
      writeSavedProgress(
        mediaKey,
        videoRef.current.currentTime,
        videoRef.current.duration
      );
    }
    setOpenMenu(null);
    onSelectQualitySource(key);
  };

  const GLASS_MENU_CLASS =
    "absolute right-0 bottom-full mb-2.5 rounded-2xl bg-[#0e0e15]/80 backdrop-blur-2xl border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_24px_56px_-12px_rgba(0,0,0,0.92)]";
  const GLASS_ITEM_ACTIVE =
    "bg-white/[0.14] border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] text-white font-semibold";
  const GLASS_ITEM_IDLE =
    "border border-transparent text-neutral-300 hover:bg-white/[0.08] hover:text-white";

  const isHls = streamType === "hls" || /\.m3u8(\?.*)?$/i.test(src.trim());

  const updateSubPrefs = (patch: Partial<SubtitlePrefs>) => {
    setSubPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(SUBTITLE_PREFS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setShowControls(false);
        setOpenMenu(null);
      }
    }, 2800);
  }, []);

  useEffect(() => {
    const videoEl = videoRef.current;
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      if (mediaKey && !isLive && videoEl) {
        writeSavedProgress(mediaKey, videoEl.currentTime, videoEl.duration);
      }
    };
  }, [mediaKey, isLive]);

  // Attach HLS.js or direct MP4 source
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    let cancelled = false;
    let resumeToastTimer: number | null = null;
    setIsBuffering(true);
    setQualityLevels([{ index: -1, label: "Auto" }]);
    setActiveQuality(-1);
    setResumedLabel(null);

    const applyResumeIfSaved = () => {
      if (isLive || !mediaKey) return;
      const saved = readSavedProgress(mediaKey);
      if (
        saved > 10 &&
        Number.isFinite(video.duration) &&
        saved < video.duration - 15
      ) {
        video.currentTime = saved;
        setCurrentTime(saved);
        setResumedLabel(`Resumed from ${formatTime(saved)}`);
        resumeToastTimer = window.setTimeout(() => setResumedLabel(null), 3200);
      }
    };

    const markReady = () => {
      if (cancelled) return;
      setIsBuffering(false);
      applyResumeIfSaved();
      onReady?.();
      video.play().catch(() => {
        // Autoplay may require user gesture in some browsers
      });
    };

    if (!isHls) {
      video.src = src;
      const onLoaded = () => markReady();
      const onError = () => {
        if (!cancelled) {
          setIsBuffering(false);
          onFatalError?.("Direct MP4 stream failed to load.");
        }
      };
      video.addEventListener("loadedmetadata", onLoaded, { once: true });
      video.addEventListener("error", onError, { once: true });
      return () => {
        cancelled = true;
        if (resumeToastTimer !== null) window.clearTimeout(resumeToastTimer);
        video.removeEventListener("loadedmetadata", onLoaded);
        video.removeEventListener("error", onError);
        video.removeAttribute("src");
        video.load();
      };
    }

    // Native Safari HLS support
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      const onLoaded = () => markReady();
      const onError = () => {
        if (!cancelled) {
          setIsBuffering(false);
          onFatalError?.("HLS stream offline or blocked by broadcaster CORS.");
        }
      };
      video.addEventListener("loadedmetadata", onLoaded, { once: true });
      video.addEventListener("error", onError, { once: true });
      return () => {
        cancelled = true;
        if (resumeToastTimer !== null) window.clearTimeout(resumeToastTimer);
        video.removeEventListener("loadedmetadata", onLoaded);
        video.removeEventListener("error", onError);
        video.removeAttribute("src");
        video.load();
      };
    }

    // Lazy-load hls.js for Chrome / Firefox / Edge
    (async () => {
      try {
        const { default: HlsLib } = await import("hls.js");
        if (cancelled) return;
        if (!HlsLib.isSupported()) {
          onFatalError?.("HLS playback is not supported in this browser.");
          return;
        }

        const hls = new HlsLib({
          enableWorker: true,
          lowLatencyMode: isLive,
          backBufferLength: 30,
        });
        hlsRef.current = hls;
        hls.loadSource(src);
        hls.attachMedia(video);

        hls.on(HlsLib.Events.MANIFEST_PARSED, (_event, data) => {
          if (cancelled) return;
          const levels: QualityLevel[] = [{ index: -1, label: "Auto" }];
          const seenHeights = new Set<number>();
          data.levels.forEach((lvl, idx) => {
            if (lvl.height && !seenHeights.has(lvl.height)) {
              seenHeights.add(lvl.height);
              levels.push({ index: idx, label: `${lvl.height}p` });
            }
          });
          levels.sort((a, b) => {
            if (a.index === -1) return -1;
            if (b.index === -1) return 1;
            return parseInt(b.label, 10) - parseInt(a.label, 10);
          });
          setQualityLevels(levels);
          markReady();
        });

        hls.on(HlsLib.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;
          if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
          } else {
            setIsBuffering(false);
            hls.destroy();
            hlsRef.current = null;
            onFatalError?.(
              data.type === HlsLib.ErrorTypes.NETWORK_ERROR
                ? "Stream is currently offline or unreachable."
                : "Unable to play this stream."
            );
          }
        });
      } catch {
        if (!cancelled) {
          setIsBuffering(false);
          onFatalError?.("Failed to initialize HLS video player.");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (resumeToastTimer !== null) window.clearTimeout(resumeToastTimer);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [src, isHls, isLive, mediaKey, onReady, onFatalError]);

  // Sync HTML5 textTracks when subtitle selection changes
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === activeSubIndex ? "showing" : "hidden";
    }
  }, [activeSubIndex, subtitles]);

  // Track fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    bumpControls();
  }, [bumpControls]);

  const skip = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v || isLive) return;
      v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
      bumpControls();
    },
    [isLive, bumpControls]
  );

  const handleSkipIntro = useCallback(() => {
    const v = videoRef.current;
    if (!v || !introRange) return;
    v.currentTime = introRange.end;
    setCurrentTime(introRange.end);
    bumpControls();
  }, [introRange, bumpControls]);

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = videoRef.current;
    if (!v || isLive) return;
    const next = Number(e.target.value);
    v.currentTime = next;
    setCurrentTime(next);
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Number(e.target.value);
    v.volume = next;
    v.muted = next === 0;
    setVolume(next);
    setIsMuted(next === 0);
  };

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
    bumpControls();
  }, [bumpControls]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
    bumpControls();
  }, [bumpControls]);

  const selectQuality = (levelIndex: number) => {
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
    }
    setActiveQuality(levelIndex);
    setOpenMenu(null);
  };

  const selectSpeed = (rate: number) => {
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
    setPlaybackRate(rate);
    setOpenMenu(null);
  };

  // Keyboard shortcuts: Space/K (play/pause), ←/→ (seek), F (fullscreen), M (mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === " " || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        skip(-10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        skip(10);
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        e.stopPropagation();
        toggleMute();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [togglePlay, skip, toggleFullscreen, toggleMute]);

  const progressPct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPct = duration > 0 ? (bufferedEnd / duration) * 100 : 0;
  const showSkipIntro =
    !isLive &&
    Boolean(introRange) &&
    currentTime >= (introRange?.start ?? 0) &&
    currentTime < (introRange?.end ?? 0);
  const showNextEpisodePrompt =
    !isLive &&
    Boolean(onNextEpisode) &&
    duration > 60 &&
    duration - currentTime <= 45;

  return (
    <div
      ref={containerRef}
      onMouseMove={bumpControls}
      onMouseLeave={() => {
        if (isPlaying) {
          setShowControls(false);
          setOpenMenu(null);
        }
      }}
      className="relative h-full w-full bg-black select-none group"
    >
      {/* Dynamic WebVTT cue styling */}
      <style>{`
        .mz-custom-video::cue {
          font-size: ${SUBTITLE_FONT_SIZES[subPrefs.size]};
          background-color: rgba(0, 0, 0, ${subPrefs.bgOpacity});
          color: #ffffff;
          text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
          line-height: 1.4;
        }
      `}</style>

      <video
        ref={videoRef}
        playsInline
        crossOrigin="anonymous"
        onClick={togglePlay}
        onDoubleClick={toggleFullscreen}
        onPlay={() => setIsPlaying(true)}
        onPause={() => {
          setIsPlaying(false);
          setShowControls(true);
          if (mediaKey && !isLive && videoRef.current) {
            writeSavedProgress(
              mediaKey,
              videoRef.current.currentTime,
              videoRef.current.duration
            );
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => setIsBuffering(false)}
        onTimeUpdate={() => {
          const v = videoRef.current;
          if (!v) return;
          setCurrentTime(v.currentTime);
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1));
          }
          if (mediaKey && !isLive) {
            const now = Date.now();
            if (now - lastSavedAtRef.current >= 5000) {
              lastSavedAtRef.current = now;
              writeSavedProgress(mediaKey, v.currentTime, v.duration);
            }
          }
        }}
        onDurationChange={() => {
          const v = videoRef.current;
          if (v && Number.isFinite(v.duration)) {
            setDuration(v.duration);
          }
        }}
        className="mz-custom-video h-full w-full object-contain cursor-pointer"
      >
        {subtitles.map((sub, i) => (
          <track
            key={`${sub.lang}-${i}`}
            kind="subtitles"
            src={sub.url}
            srcLang={sub.lang}
            label={sub.label}
          />
        ))}
      </video>

      {/* Resumed-from-timestamp pill */}
      {resumedLabel && (
        <div className="pointer-events-none absolute top-3 left-3 z-20 rounded-full bg-black/70 backdrop-blur-md border border-white/15 px-3 py-1 text-[11px] font-medium text-white">
          {resumedLabel}
        </div>
      )}

      {/* Skip Intro / Next Episode floating CTAs */}
      {showSkipIntro && (
        <button
          type="button"
          onClick={handleSkipIntro}
          className="absolute right-4 bottom-20 z-20 btn-glass px-4 py-2 text-xs font-semibold text-white"
        >
          <SkipForward className="h-3.5 w-3.5" />
          <span>Skip Intro</span>
        </button>
      )}

      {showNextEpisodePrompt && onNextEpisode && (
        <button
          type="button"
          onClick={onNextEpisode}
          className="absolute right-4 bottom-20 z-20 btn-primary px-4 py-2 text-xs font-semibold"
        >
          <SkipForward className="h-3.5 w-3.5" />
          <span>{nextEpisodeLabel}</span>
        </button>
      )}

      {/* Buffering Spinner */}
      {isBuffering && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
          <div className="h-10 w-10 rounded-full border-2 border-white/25 border-t-white animate-spin" />
        </div>
      )}

      {/* Center Play Indicator when Paused */}
      {!isPlaying && !isBuffering && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="Play video"
          className="absolute inset-0 flex items-center justify-center bg-black/20 transition-opacity"
        >
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white shadow-2xl hover:scale-105 transition-transform">
            <Play className="h-7 w-7 fill-white ml-0.5" />
          </span>
        </button>
      )}

      {/* Liquid Glass Bottom Controls Dock */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 px-2.5 sm:px-3.5 pb-2.5 sm:pb-3.5 pt-12 bg-gradient-to-t from-black/85 via-black/35 to-transparent transition-opacity duration-200 ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="rounded-2xl bg-[#0e0e15]/68 backdrop-blur-2xl border border-white/[0.14] shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_16px_40px_-10px_rgba(0,0,0,0.85)] px-3 py-2">
        {/* Seek Bar */}
        {!isLive && (
          <div className="relative mb-1.5 flex items-center h-4 group/seek">
            <div className="relative h-1 group-hover/seek:h-1.5 w-full rounded-full bg-white/20 overflow-hidden transition-all">
              <div
                className="absolute inset-y-0 left-0 bg-white/35"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-white shadow-[0_0_10px_rgba(255,255,255,0.65)]"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.5}
              value={currentTime}
              onChange={handleSeek}
              aria-label="Seek timeline"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-white">
          {/* Left Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 transition-colors"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4 fill-white" />
              ) : (
                <Play className="h-4 w-4 fill-white ml-0.5" />
              )}
            </button>

            {!isLive && (
              <>
                <button
                  type="button"
                  onClick={() => skip(-10)}
                  aria-label="Rewind 10 seconds"
                  title="Back 10s (←)"
                  className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => skip(10)}
                  aria-label="Forward 10 seconds"
                  title="Forward 10s (→)"
                  className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 transition-colors"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {onNextEpisode && (
              <button
                type="button"
                onClick={onNextEpisode}
                aria-label={nextEpisodeLabel}
                title={nextEpisodeLabel}
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 transition-colors"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            )}

            {/* Volume */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? "Unmute (M)" : "Mute (M)"}
                title="Mute / Unmute (M)"
                className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 transition-colors"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={handleVolumeChange}
                aria-label="Volume"
                className="hidden sm:block w-16 accent-white cursor-pointer"
              />
            </div>

            {isLive ? (
              <span className="ml-1 inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 border border-rose-400/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-200">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                Live
              </span>
            ) : (
              <span className="ml-1 text-[11px] sm:text-xs font-medium text-white/85 tabular-nums">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            )}
          </div>

          {/* Right Controls: Subtitles + Style, Speed, Quality, PiP, Fullscreen */}
          <div className="relative flex items-center gap-1">
            {subtitles.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((m) => (m === "subs" ? null : "subs"))
                  }
                  aria-label="Subtitles & appearance"
                  title="Subtitles"
                  className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                    activeSubIndex >= 0
                      ? "bg-white/20 text-white"
                      : "hover:bg-white/15 text-white/80"
                  }`}
                >
                  <Captions className="h-4 w-4" />
                </button>
                {openMenu === "subs" && (
                  <div className={`${GLASS_MENU_CLASS} w-56 p-2 space-y-2`}>
                    <div className="space-y-0.5 max-h-48 overflow-y-auto pr-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                        Subtitles
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveSubIndex(-1)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                          activeSubIndex === -1
                            ? GLASS_ITEM_ACTIVE
                            : GLASS_ITEM_IDLE
                        }`}
                      >
                        Off
                      </button>
                      {subtitles.map((sub, i) => (
                        <button
                          key={`${sub.lang}-${i}`}
                          type="button"
                          onClick={() => setActiveSubIndex(i)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs truncate transition-all ${
                            activeSubIndex === i
                              ? GLASS_ITEM_ACTIVE
                              : GLASS_ITEM_IDLE
                          }`}
                        >
                          {sub.label}
                        </button>
                      ))}
                    </div>

                    <div className="border-t border-white/10 pt-2 space-y-1.5 px-1">
                      <div className="flex items-center justify-between text-[10px] text-neutral-400">
                        <span>Size</span>
                        <div className="flex gap-1">
                          {(["sm", "md", "lg"] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => updateSubPrefs({ size: sz })}
                              className={`px-2 py-0.5 rounded-full uppercase transition-all ${
                                subPrefs.size === sz
                                  ? "bg-white text-neutral-950 font-bold"
                                  : "bg-white/10 text-neutral-300 hover:bg-white/15"
                              }`}
                            >
                              {sz}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-neutral-400">
                        <span>Bg</span>
                        <div className="flex gap-1">
                          {(
                            [
                              { v: "0", label: "0%" },
                              { v: "0.5", label: "50%" },
                              { v: "0.85", label: "85%" },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.v}
                              type="button"
                              onClick={() =>
                                updateSubPrefs({ bgOpacity: opt.v })
                              }
                              className={`px-1.5 py-0.5 rounded-full transition-all ${
                                subPrefs.bgOpacity === opt.v
                                  ? "bg-white text-neutral-950 font-bold"
                                  : "bg-white/10 text-neutral-300 hover:bg-white/15"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!isLive && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((m) => (m === "speed" ? null : "speed"))
                  }
                  aria-label="Playback speed"
                  title="Playback speed"
                  className={`flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-all ${
                    openMenu === "speed"
                      ? "bg-white/20 text-white border border-white/20"
                      : "text-white/85 hover:bg-white/15 border border-transparent"
                  }`}
                >
                  <FastForward className="h-3.5 w-3.5" />
                  <span>{playbackRate}x</span>
                </button>
                {openMenu === "speed" && (
                  <div className={`${GLASS_MENU_CLASS} w-28 p-1.5 space-y-0.5`}>
                    <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                      Speed
                    </div>
                    {PLAYBACK_RATES.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => selectSpeed(rate)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                          playbackRate === rate
                            ? GLASS_ITEM_ACTIVE
                            : GLASS_ITEM_IDLE
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showQualityMenu && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setOpenMenu((m) => (m === "quality" ? null : "quality"))
                  }
                  aria-label="Video quality"
                  title="Video quality"
                  className={`flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold transition-all ${
                    openMenu === "quality"
                      ? "bg-white/20 text-white border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                      : "bg-white/[0.08] hover:bg-white/[0.16] text-white/90 border border-white/[0.12]"
                  }`}
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>{activeQualityBadge}</span>
                </button>
                {openMenu === "quality" && (
                  <div className={`${GLASS_MENU_CLASS} w-44 p-1.5 space-y-0.5`}>
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                      Quality
                    </div>
                    {hasExternalQualities
                      ? qualitySources.map((q) => {
                          const isActive = q.key === activeQualitySourceKey;
                          const badge =
                            q.quality === "2160p"
                              ? "4K"
                              : q.quality === "1080p" || q.quality === "720p"
                              ? "HD"
                              : q.streamType?.toUpperCase();
                          return (
                            <button
                              key={q.key}
                              type="button"
                              onClick={() => handleSelectExternalQuality(q.key)}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                                isActive ? GLASS_ITEM_ACTIVE : GLASS_ITEM_IDLE
                              }`}
                            >
                              <span className="truncate">
                                {q.quality || q.label}
                              </span>
                              {badge && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold tracking-wider ${
                                    isActive
                                      ? "bg-white/20 text-white"
                                      : "bg-white/[0.08] text-neutral-400"
                                  }`}
                                >
                                  {badge}
                                </span>
                              )}
                            </button>
                          );
                        })
                      : qualityLevels.map((lvl) => (
                          <button
                            key={lvl.index}
                            type="button"
                            onClick={() => selectQuality(lvl.index)}
                            className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                              activeQuality === lvl.index
                                ? GLASS_ITEM_ACTIVE
                                : GLASS_ITEM_IDLE
                            }`}
                          >
                            {lvl.label}
                          </button>
                        ))}
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              title="Fullscreen (F)"
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/15 text-white/85 transition-colors"
            >
              {isFullscreen ? (
                <Minimize className="h-4 w-4" />
              ) : (
                <Maximize className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
};

export default CustomVideoPlayer;
