import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Captions,
  Check,
  ChevronLeft,
  FastForward,
  Languages,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type Hls from "hls.js";
import type { SubtitleTrack } from "../../utils/streamAggregator";
import {
  AUTO_TRANSLATE_LANGUAGES,
  type TranslateEngine,
  translateSubtitleTrack,
} from "../../utils/subtitleTranslator";

interface QualityLevel {
  index: number; // -1 for Auto
  label: string;
}

type SubtitleSize = "sm" | "md" | "lg";
type SubtitleBgOpacity = "0" | "0.5" | "0.85";
type SubtitleColor = "#ffffff" | "#fde047" | "#67e8f9" | "#86efac" | "#f9a8d4";
type SubtitleAlign = "left" | "center" | "right";

interface SubtitlePrefs {
  size: SubtitleSize;
  bgOpacity: SubtitleBgOpacity;
  color: SubtitleColor;
  /** 0 = bottom, 75 = near top */
  positionY: number;
  align: SubtitleAlign;
}

const SUBTITLE_COLORS: Array<{ value: SubtitleColor; label: string }> = [
  { value: "#ffffff", label: "White" },
  { value: "#fde047", label: "Yellow" },
  { value: "#67e8f9", label: "Cyan" },
  { value: "#86efac", label: "Mint" },
  { value: "#f9a8d4", label: "Pink" },
];

const DEFAULT_SUBTITLE_PREFS: SubtitlePrefs = {
  size: "md",
  bgOpacity: "0.5",
  color: "#ffffff",
  positionY: 8,
  align: "center",
};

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

const SUBTITLE_FONT_SIZES_INLINE: Record<SubtitleSize, string> = {
  sm: "clamp(11px, 2.2vmin, 15px)",
  md: "clamp(13px, 2.7vmin, 19px)",
  lg: "clamp(15px, 3.3vmin, 24px)",
};

const SUBTITLE_FONT_SIZES_FULLSCREEN: Record<SubtitleSize, string> = {
  sm: "clamp(13px, 3.6vmin, 20px)",
  md: "clamp(15px, 4.4vmin, 26px)",
  lg: "clamp(18px, 5.2vmin, 34px)",
};

type FullscreenElementWithWebkit = HTMLDivElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type DocumentWithWebkit = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type VideoWithWebkitFs = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
};

type ScreenOrientationWithLock = ScreenOrientation & {
  lock?: (orientation: string) => Promise<void>;
};

function formatCueText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:i|b|u|c|v|font|ruby|rt|lang)\b[^>]*>/gi, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

function readSavedProgress(mediaKey?: string): number {
  if (!mediaKey || typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return 0;
    const map = JSON.parse(raw) as Record<string, { t: number; ts: number }>;
    const entry = map[mediaKey];
    return entry && typeof entry.t === "number" && entry.t > 5 ? entry.t : 0;
  } catch {
    return 0;
  }
}

function clearSavedProgress(mediaKey: string): void {
  if (!mediaKey || typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw) as Record<string, { t: number; ts: number }>;
    delete map[mediaKey];
    window.localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

function writeSavedProgress(mediaKey: string, seconds: number, duration: number): void {
  if (!mediaKey || typeof window === "undefined" || !Number.isFinite(seconds)) return;
  try {
    // Never overwrite/wipe existing progress with 0 on unmount/error
    if (seconds < 5) return;

    const raw = window.localStorage.getItem(PROGRESS_STORAGE_KEY);
    const map: Record<string, { t: number; ts: number }> = raw ? JSON.parse(raw) : {};

    // Clear only when the viewer has genuinely finished (> 95% watched)
    if (duration > 0 && Number.isFinite(duration) && seconds / duration > 0.95) {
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
  if (typeof window === "undefined") return { ...DEFAULT_SUBTITLE_PREFS };
  try {
    const raw = window.localStorage.getItem(SUBTITLE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_SUBTITLE_PREFS };
    const parsed = JSON.parse(raw) as Partial<SubtitlePrefs>;
    const validColor = SUBTITLE_COLORS.some((c) => c.value === parsed.color)
      ? (parsed.color as SubtitleColor)
      : DEFAULT_SUBTITLE_PREFS.color;
    const validAlign: SubtitleAlign =
      parsed.align === "left" || parsed.align === "right" ? parsed.align : "center";
    const posY =
      typeof parsed.positionY === "number" && Number.isFinite(parsed.positionY)
        ? Math.max(0, Math.min(75, Math.round(parsed.positionY)))
        : DEFAULT_SUBTITLE_PREFS.positionY;
    return {
      size: parsed.size === "sm" || parsed.size === "lg" ? parsed.size : "md",
      bgOpacity:
        parsed.bgOpacity === "0" || parsed.bgOpacity === "0.85"
          ? parsed.bgOpacity
          : "0.5",
      color: validColor,
      positionY: posY,
      align: validAlign,
    };
  } catch {
    return { ...DEFAULT_SUBTITLE_PREFS };
  }
}

function convertSrtToVtt(raw: string): string {
  const cleaned = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (cleaned.trimStart().startsWith("WEBVTT")) return cleaned;
  return (
    "WEBVTT\n\n" +
    cleaned.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
  );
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
  const latestTimeRef = useRef<number>(0);
  const latestDurationRef = useRef<number>(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCompactPlayer, setIsCompactPlayer] = useState(false);
  const [isNativeVideoFs, setIsNativeVideoFs] = useState(false);
  const [activeCueText, setActiveCueText] = useState("");
  const [showControls, setShowControls] = useState(true);
  const [resumedLabel, setResumedLabel] = useState<string | null>(null);
  const lastCueTextRef = useRef("");
  const syncTracksRef = useRef<(() => void) | null>(null);

  const [qualityLevels, setQualityLevels] = useState<QualityLevel[]>([
    { index: -1, label: "Auto" },
  ]);
  const [activeQuality, setActiveQuality] = useState<number>(-1);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [activeSubIndex, setActiveSubIndex] = useState<number>(-1);
  const [uploadedSubtitles, setUploadedSubtitles] = useState<SubtitleTrack[]>(
    []
  );
  const [isTranslating, setIsTranslating] = useState(false);
  const [translateProgress, setTranslateProgress] = useState(0);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [translateLang, setTranslateLang] = useState<string>(() => {
    if (typeof window === "undefined") return "si";
    try {
      return window.localStorage.getItem("mz:sub_translate_lang") || "si";
    } catch {
      return "si";
    }
  });
  const [subSyncOffset, setSubSyncOffset] = useState<number>(0);
  const [hoverSeek, setHoverSeek] = useState<{ pct: number; time: number } | null>(
    null
  );
  const [skipFeedback, setSkipFeedback] = useState<{
    side: "left" | "right";
    label: string;
    nonce: number;
  } | null>(null);
  const skipFeedbackTimerRef = useRef<number | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const originalCueTimesRef = useRef<WeakMap<VTTCue, { start: number; end: number }>>(
    new WeakMap()
  );
  const subFileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadedUrlsRef = useRef<string[]>([]);
  const translateAbortRef = useRef<AbortController | null>(null);
  const [subPrefs, setSubPrefs] = useState<SubtitlePrefs>(() =>
    readSubtitlePrefs()
  );

  const allSubtitles = useMemo(
    () => [...subtitles, ...uploadedSubtitles],
    [subtitles, uploadedSubtitles]
  );

  useEffect(() => {
    return () => {
      translateAbortRef.current?.abort();
      if (skipFeedbackTimerRef.current !== null) {
        window.clearTimeout(skipFeedbackTimerRef.current);
      }
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
      uploadedUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      uploadedUrlsRef.current = [];
    };
  }, []);

  const handleTranslateSubtitle = async () => {
    if (isTranslating) return;

    const langObj =
      AUTO_TRANSLATE_LANGUAGES.find((l) => l.code === translateLang) ||
      AUTO_TRANSLATE_LANGUAGES[0];
    const baseName = langObj.label.split(" (")[0];
    const aiLabel = `${baseName} (AI)`;
    const autoLabel = `${baseName} (Auto)`;

    // If this language was already translated for this video, select it immediately
    const existingIdx = allSubtitles.findIndex(
      (s) =>
        s.lang === langObj.code &&
        (s.label === aiLabel || s.label === autoLabel)
    );
    if (existingIdx >= 0) {
      setActiveSubIndex(existingIdx);
      setOpenMenu(null);
      return;
    }

    // Pick currently active subtitle, or English track, or first available track
    const sourceTrack =
      (activeSubIndex >= 0 ? allSubtitles[activeSubIndex] : undefined) ||
      allSubtitles.find((s) =>
        /\b(en|eng|english)\b/i.test(`${s.lang} ${s.label}`)
      ) ||
      allSubtitles[0];

    if (!sourceTrack?.url) return;

    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;

    setIsTranslating(true);
    setTranslateProgress(0);
    setTranslateError(null);

    try {
      const engineState: { value: TranslateEngine } = { value: "standard" };
      const vttText = await translateSubtitleTrack(
        sourceTrack.url,
        langObj.code,
        (pct) => setTranslateProgress(pct),
        controller.signal,
        (engine) => {
          engineState.value = engine;
        }
      );
      if (controller.signal.aborted) return;

      const blobUrl = URL.createObjectURL(
        new Blob([vttText], { type: "text/vtt;charset=utf-8" })
      );
      uploadedUrlsRef.current.push(blobUrl);

      const targetLabel = engineState.value === "ai" ? aiLabel : autoLabel;
      const nextIndex = subtitles.length + uploadedSubtitles.length;
      setUploadedSubtitles((prev) => [
        ...prev,
        { lang: langObj.code, label: targetLabel, url: blobUrl },
      ]);
      setActiveSubIndex(nextIndex);
      setOpenMenu(null);
    } catch (err) {
      if (!controller.signal.aborted) {
        setTranslateError(
          err instanceof Error ? err.message : "Translation failed"
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsTranslating(false);
      }
    }
  };

  const handleSubtitleUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const rawText = await file.text();
      const vttText = convertSrtToVtt(rawText);
      const blobUrl = URL.createObjectURL(
        new Blob([vttText], { type: "text/vtt;charset=utf-8" })
      );
      uploadedUrlsRef.current.push(blobUrl);
      const cleanLabel = file.name.replace(/\.(srt|vtt)$/i, "") || "Uploaded Sub";
      const nextIndex = subtitles.length + uploadedSubtitles.length;
      setUploadedSubtitles((prev) => [
        ...prev,
        { lang: "custom", label: `${cleanLabel} (Local)`, url: blobUrl },
      ]);
      setActiveSubIndex(nextIndex);
      setOpenMenu(null);
    } catch {
      // Ignore unreadable subtitle files
    }
  };
  const [openMenu, setOpenMenu] = useState<"quality" | "speed" | "subs" | null>(
    null
  );
  const [subMenuView, setSubMenuView] = useState<"tracks" | "customize">(
    "tracks"
  );
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;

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
    "overflow-y-auto overscroll-contain rounded-2xl bg-[#0e0e15]/88 backdrop-blur-2xl border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_24px_56px_-12px_rgba(0,0,0,0.92)]";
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

  const resetSubPrefs = () => {
    updateSubPrefs({ ...DEFAULT_SUBTITLE_PREFS });
    setSubSyncOffset(0);
  };

  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (
        videoRef.current &&
        !videoRef.current.paused &&
        !openMenuRef.current
      ) {
        setShowControls(false);
        setOpenMenu(null);
      }
    }, 2800);
  }, []);

  useEffect(() => {
    if (openMenu === null && videoRef.current && !videoRef.current.paused) {
      bumpControls();
    }
  }, [openMenu, bumpControls]);

  // Persist playback progress on unmount, tab close, refresh, or page backgrounding
  useEffect(() => {
    const flushProgress = () => {
      if (!mediaKey || isLive) return;
      const v = videoRef.current;
      const t = v && v.currentTime > 5 ? v.currentTime : latestTimeRef.current;
      const d =
        v && Number.isFinite(v.duration) && v.duration > 0
          ? v.duration
          : latestDurationRef.current;
      if (t > 5) {
        writeSavedProgress(mediaKey, t, d);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushProgress();
    };

    window.addEventListener("pagehide", flushProgress);
    window.addEventListener("beforeunload", flushProgress);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      window.removeEventListener("pagehide", flushProgress);
      window.removeEventListener("beforeunload", flushProgress);
      document.removeEventListener("visibilitychange", onVisibility);
      flushProgress();
    };
  }, [mediaKey, isLive]);

  // Attach HLS.js or direct MP4 source
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    let cancelled = false;
    let hasResumed = false;
    let resumeToastTimer: number | null = null;
    setIsBuffering(true);
    setQualityLevels([{ index: -1, label: "Auto" }]);
    setActiveQuality(-1);
    setResumedLabel(null);

    const applyResumeIfSaved = () => {
      if (cancelled || hasResumed || isLive || !mediaKey) return;
      const saved = readSavedProgress(mediaKey);
      if (saved <= 5) {
        hasResumed = true;
        return;
      }
      const dur = video.duration;
      const hasFiniteDur = Number.isFinite(dur) && dur > 0;
      if (hasFiniteDur && saved >= dur - 15) {
        hasResumed = true;
        return;
      }
      if (video.readyState < 1 && !hasFiniteDur) return;

      hasResumed = true;
      video.currentTime = saved;
      latestTimeRef.current = saved;
      setCurrentTime(saved);
      setResumedLabel(`Resumed from ${formatTime(saved)}`);
      if (resumeToastTimer !== null) window.clearTimeout(resumeToastTimer);
      resumeToastTimer = window.setTimeout(() => setResumedLabel(null), 5000);
    };

    const onCanResume = () => applyResumeIfSaved();
    video.addEventListener("loadedmetadata", onCanResume);
    video.addEventListener("durationchange", onCanResume);
    video.addEventListener("canplay", onCanResume);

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
        video.removeEventListener("loadedmetadata", onCanResume);
        video.removeEventListener("durationchange", onCanResume);
        video.removeEventListener("canplay", onCanResume);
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
        video.removeEventListener("loadedmetadata", onCanResume);
        video.removeEventListener("durationchange", onCanResume);
        video.removeEventListener("canplay", onCanResume);
        video.removeEventListener("loadedmetadata", onLoaded);
        video.removeEventListener("error", onError);
        video.removeAttribute("src");
        video.load();
      };
    }

    // Lazy-load hls.js for Chrome / Firefox / Edge
    let recoveryTimer: number | null = null;
    (async () => {
      try {
        const { default: HlsLib } = await import("hls.js");
        if (cancelled) return;
        if (!HlsLib.isSupported()) {
          onFatalError?.("HLS playback is not supported in this browser.");
          return;
        }

        const retryPolicy = {
          maxNumRetry: 6,
          retryDelayMs: 1000,
          maxRetryDelayMs: 8000,
          backoff: "exponential" as const,
        };

        const hls = new HlsLib({
          enableWorker: true,
          lowLatencyMode: isLive,
          backBufferLength: 30,
          fragLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 15000,
              maxLoadTimeMs: 120000,
              timeoutRetry: retryPolicy,
              errorRetry: retryPolicy,
            },
          },
          manifestLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 15000,
              maxLoadTimeMs: 30000,
              timeoutRetry: retryPolicy,
              errorRetry: retryPolicy,
            },
          },
          playlistLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 15000,
              maxLoadTimeMs: 30000,
              timeoutRetry: retryPolicy,
              errorRetry: retryPolicy,
            },
          },
          keyLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: 15000,
              maxLoadTimeMs: 30000,
              timeoutRetry: retryPolicy,
              errorRetry: retryPolicy,
            },
          },
        });
        hlsRef.current = hls;
        let networkRecoveryAttempts = 0;
        let mediaRecoveryAttempts = 0;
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

        hls.on(HlsLib.Events.FRAG_LOADED, () => {
          networkRecoveryAttempts = 0;
        });

        hls.on(HlsLib.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;
          if (data.type === HlsLib.ErrorTypes.NETWORK_ERROR && networkRecoveryAttempts < 4) {
            networkRecoveryAttempts += 1;
            setIsBuffering(true);
            if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
            const delayMs = Math.min(1000 * 2 ** (networkRecoveryAttempts - 1), 6000);
            recoveryTimer = window.setTimeout(() => {
              recoveryTimer = null;
              if (!cancelled && hlsRef.current === hls) {
                hls.startLoad();
              }
            }, delayMs);
          } else if (data.type === HlsLib.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts < 2) {
            mediaRecoveryAttempts += 1;
            if (mediaRecoveryAttempts === 2) {
              hls.swapAudioCodec();
            }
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
      if (recoveryTimer !== null) window.clearTimeout(recoveryTimer);
      video.removeEventListener("loadedmetadata", onCanResume);
      video.removeEventListener("durationchange", onCanResume);
      video.removeEventListener("canplay", onCanResume);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [src, isHls, isLive, mediaKey, onReady, onFatalError]);

  // Reset subtitle sync offset when switching subtitle tracks
  useEffect(() => {
    setSubSyncOffset(0);
  }, [activeSubIndex]);

  const updateActiveCueText = useCallback(
    (track?: TextTrack) => {
      if (!track || isNativeVideoFs) {
        if (lastCueTextRef.current !== "") {
          lastCueTextRef.current = "";
          setActiveCueText("");
        }
        return;
      }
      const activeCues = track.activeCues;
      const lines: string[] = [];
      if (activeCues) {
        for (let i = 0; i < activeCues.length; i++) {
          const cue = activeCues[i] as VTTCue | undefined;
          if (cue && typeof cue.text === "string") {
            const formatted = formatCueText(cue.text);
            if (formatted) lines.push(formatted);
          }
        }
      }
      const nextText = lines.join("\n");
      if (lastCueTextRef.current !== nextText) {
        lastCueTextRef.current = nextText;
        setActiveCueText(nextText);
      }
    },
    [isNativeVideoFs]
  );

  // Sync HTML5 textTracks + apply live subtitle sync offset & drive custom overlay
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const applyCueLayoutAndSync = (track: TextTrack) => {
      const cues = track.cues;
      if (!cues) return;
      const linePct = Math.max(8, Math.min(92, 92 - subPrefs.positionY));
      const posPct =
        subPrefs.align === "left" ? 10 : subPrefs.align === "right" ? 90 : 50;

      for (let j = 0; j < cues.length; j++) {
        const cue = cues[j] as VTTCue;
        if (!cue) continue;

        let orig = originalCueTimesRef.current.get(cue);
        if (!orig) {
          orig = { start: cue.startTime, end: cue.endTime };
          originalCueTimesRef.current.set(cue, orig);
        }
        const nextStart = Math.max(0, orig.start + subSyncOffset);
        const nextEnd = Math.max(nextStart + 0.1, orig.end + subSyncOffset);
        if (cue.startTime !== nextStart) cue.startTime = nextStart;
        if (cue.endTime !== nextEnd) cue.endTime = nextEnd;

        if (isNativeVideoFs) {
          try {
            cue.snapToLines = false;
            cue.line = linePct;
            cue.align = subPrefs.align;
            cue.position = posPct;
            cue.size = 90;
          } catch {
            // Some browsers restrict certain cue properties
          }
        }
      }
    };

    const sync = () => {
      const tracks = video.textTracks;
      let activeTrackFound: TextTrack | undefined;
      for (let i = 0; i < tracks.length; i++) {
        const isActive = i === activeSubIndex;
        if (isActive) {
          tracks[i].mode = isNativeVideoFs ? "showing" : "hidden";
          applyCueLayoutAndSync(tracks[i]);
          activeTrackFound = tracks[i];
        } else {
          tracks[i].mode = "disabled";
        }
      }
      updateActiveCueText(activeTrackFound);
    };

    syncTracksRef.current = sync;
    sync();
    const raf = window.requestAnimationFrame(sync);
    const timer = window.setTimeout(sync, 350);

    const activeTrack =
      activeSubIndex >= 0 ? video.textTracks[activeSubIndex] : undefined;
    const onCueChange = () => {
      if (activeTrack) {
        applyCueLayoutAndSync(activeTrack);
        updateActiveCueText(activeTrack);
      }
    };
    activeTrack?.addEventListener("cuechange", onCueChange);

    return () => {
      if (syncTracksRef.current === sync) {
        syncTracksRef.current = null;
      }
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      activeTrack?.removeEventListener("cuechange", onCueChange);
    };
  }, [
    activeSubIndex,
    allSubtitles,
    subSyncOffset,
    subPrefs.positionY,
    subPrefs.align,
    isNativeVideoFs,
    updateActiveCueText,
  ]);

  const lockLandscapeIfMobile = useCallback(() => {
    if (typeof window === "undefined") return;
    const isCoarseOrSmall =
      window.matchMedia?.("(pointer: coarse)")?.matches ||
      Math.min(
        window.screen?.width || window.innerWidth,
        window.screen?.height || window.innerHeight
      ) <= 900;
    if (!isCoarseOrSmall) return;

    const v = videoRef.current;
    if (v && v.videoWidth > 0 && v.videoHeight > v.videoWidth) {
      return;
    }

    try {
      const orientation = window.screen?.orientation as
        | ScreenOrientationWithLock
        | undefined;
      orientation?.lock?.("landscape")?.catch?.(() => {});
    } catch {
      // Ignore unsupported orientation lock
    }
  }, []);

  const unlockOrientation = useCallback(() => {
    if (typeof window === "undefined") return;
    try {
      window.screen?.orientation?.unlock?.();
    } catch {
      // Ignore unsupported orientation unlock
    }
  }, []);

  // Track fullscreen state (+ mobile orientation lock/unlock & iOS native video fullscreen)
  useEffect(() => {
    const doc = document as DocumentWithWebkit;
    const onFsChange = () => {
      const fsActive = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      setIsFullscreen(fsActive);
      if (fsActive) {
        lockLandscapeIfMobile();
      } else {
        unlockOrientation();
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    document.addEventListener("webkitfullscreenchange", onFsChange);

    const video = videoRef.current;
    const onWebkitBeginFs = () => {
      setIsNativeVideoFs(true);
      setIsFullscreen(true);
    };
    const onWebkitEndFs = () => {
      setIsNativeVideoFs(false);
      setIsFullscreen(false);
      unlockOrientation();
    };
    video?.addEventListener("webkitbeginfullscreen", onWebkitBeginFs);
    video?.addEventListener("webkitendfullscreen", onWebkitEndFs);

    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      document.removeEventListener("webkitfullscreenchange", onFsChange);
      video?.removeEventListener("webkitbeginfullscreen", onWebkitBeginFs);
      video?.removeEventListener("webkitendfullscreen", onWebkitEndFs);
      unlockOrientation();
    };
  }, [lockLandscapeIfMobile, unlockOrientation]);

  // Measure player container so tiny portrait/PiP frames use a full-height sheet portal
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === "undefined") return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setIsCompactPlayer(rect.height < 320 || rect.width < 520);
    };

    updateSize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(updateSize);
      ro.observe(el);
    }
    window.addEventListener("resize", updateSize);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateSize);
    };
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

  const triggerSkipFeedback = useCallback((delta: number) => {
    setSkipFeedback({
      side: delta < 0 ? "left" : "right",
      label: delta < 0 ? `${delta}s` : `+${delta}s`,
      nonce: Date.now(),
    });
    if (skipFeedbackTimerRef.current !== null) {
      window.clearTimeout(skipFeedbackTimerRef.current);
    }
    skipFeedbackTimerRef.current = window.setTimeout(() => {
      setSkipFeedback(null);
    }, 650);
  }, []);

  const skip = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v || isLive) return;
      v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + delta));
      triggerSkipFeedback(delta);
      bumpControls();
    },
    [isLive, bumpControls, triggerSkipFeedback]
  );

  const handleVideoClick = useCallback(() => {
    if (openMenuRef.current !== null) {
      setOpenMenu(null);
      bumpControls();
      return;
    }
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      togglePlay();
    }, 200);
  }, [togglePlay, bumpControls]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current as FullscreenElementWithWebkit | null;
    const doc = document as DocumentWithWebkit;
    const video = videoRef.current as VideoWithWebkitFs | null;
    if (!el) return;

    const fsElement = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (!fsElement && !isNativeVideoFs) {
      if (el.requestFullscreen) {
        Promise.resolve(el.requestFullscreen())
          .then(() => lockLandscapeIfMobile())
          .catch(() => {});
      } else if (el.webkitRequestFullscreen) {
        Promise.resolve(el.webkitRequestFullscreen())
          .then(() => lockLandscapeIfMobile())
          .catch(() => {});
      } else if (video?.webkitEnterFullscreen) {
        try {
          video.webkitEnterFullscreen();
          lockLandscapeIfMobile();
        } catch {
          // Ignore iOS fullscreen errors
        }
      }
    } else {
      unlockOrientation();
      if (doc.exitFullscreen && doc.fullscreenElement) {
        doc.exitFullscreen().catch(() => {});
      } else if (doc.webkitExitFullscreen && doc.webkitFullscreenElement) {
        Promise.resolve(doc.webkitExitFullscreen()).catch(() => {});
      } else if (isNativeVideoFs && video?.webkitExitFullscreen) {
        try {
          video.webkitExitFullscreen();
        } catch {
          // Ignore iOS exit fullscreen errors
        }
      }
    }
    bumpControls();
  }, [isNativeVideoFs, lockLandscapeIfMobile, unlockOrientation, bumpControls]);

  const handleVideoDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLVideoElement>) => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      if (!isLive && relX < 0.32) {
        skip(-10);
      } else if (!isLive && relX > 0.68) {
        skip(10);
      } else {
        toggleFullscreen();
      }
    },
    [isLive, skip, toggleFullscreen]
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

      if (e.key === "Escape" && openMenuRef.current !== null) {
        e.preventDefault();
        e.stopPropagation();
        setOpenMenu(null);
        bumpControls();
        return;
      }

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
  }, [togglePlay, skip, toggleFullscreen, toggleMute, bumpControls]);

  const useMobileSheet =
    isCompactPlayer && !isFullscreen && typeof document !== "undefined";

  const renderActiveMenuContent = () => {
    if (!openMenu) return null;

    if (openMenu === "subs" && !isLive) {
      return (
        <div
          className={`flex flex-col overflow-hidden rounded-2xl border border-white/[0.16] shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_24px_56px_-12px_rgba(0,0,0,0.92)] ${
            useMobileSheet
              ? "w-full max-w-sm max-h-[75dvh] bg-[#111119]/95"
              : "pointer-events-auto w-72 max-w-full max-h-[min(24rem,100%)] bg-[#0e0e15]/88 backdrop-blur-2xl"
          }`}
        >
          {subMenuView === "tracks" ? (
            <>
              {/* Tracks Header with Gear Icon to open Customize */}
              <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-white/10 shrink-0">
                <span className="text-xs font-semibold text-white">
                  Subtitles
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSubMenuView("customize")}
                    aria-label="Customize subtitles"
                    title="Customize subtitles"
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 px-2.5 py-1 text-[11px] font-medium text-white/90 transition-colors"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    <span>Customize</span>
                  </button>
                  {useMobileSheet && (
                    <button
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      aria-label="Close subtitles menu"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-neutral-300 hover:text-white transition-colors"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Track List */}
              <div className="flex-1 overflow-y-auto overscroll-contain p-2 space-y-1">
                <button
                  type="button"
                  onClick={() => setActiveSubIndex(-1)}
                  className={`w-full flex items-center justify-between gap-2 text-left px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                    activeSubIndex === -1
                      ? GLASS_ITEM_ACTIVE
                      : GLASS_ITEM_IDLE
                  }`}
                >
                  <span>Off</span>
                  {activeSubIndex === -1 && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-white" />
                  )}
                </button>
                {allSubtitles.map((sub, i) => (
                  <button
                    key={`${sub.url}-${i}`}
                    type="button"
                    onClick={() => setActiveSubIndex(i)}
                    className={`w-full flex items-center justify-between gap-2 text-left px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                      activeSubIndex === i
                        ? GLASS_ITEM_ACTIVE
                        : GLASS_ITEM_IDLE
                    }`}
                  >
                    <span className="truncate">{sub.label}</span>
                    {activeSubIndex === i && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-white" />
                    )}
                  </button>
                ))}
              </div>

              {/* Footer: Auto-Translate & Upload */}
              <div className="border-t border-white/10 p-2 space-y-1.5 shrink-0 bg-white/[0.02]">
                {allSubtitles.length > 0 && (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Translate subtitle language"
                      value={translateLang}
                      disabled={isTranslating}
                      onChange={(e) => {
                        const next = e.target.value;
                        setTranslateLang(next);
                        try {
                          window.localStorage.setItem(
                            "mz:sub_translate_lang",
                            next
                          );
                        } catch {
                          // Ignore storage errors
                        }
                      }}
                      className="min-w-0 flex-1 rounded-xl bg-[#161620] border border-white/[0.14] px-2 py-1 text-[11px] text-white focus:outline-none focus:border-white/30"
                    >
                      {AUTO_TRANSLATE_LANGUAGES.map((l) => (
                        <option
                          key={l.code}
                          value={l.code}
                          className="bg-[#12121a] text-white"
                        >
                          {l.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={isTranslating}
                      onClick={handleTranslateSubtitle}
                      className={`shrink-0 flex items-center justify-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition-all ${
                        isTranslating
                          ? "bg-white/[0.14] border-white/20 text-white cursor-wait"
                          : "bg-white/[0.14] hover:bg-white/[0.22] border-white/[0.2] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                      }`}
                    >
                      {isTranslating ? (
                        <>
                          <Loader2 className="h-3 w-3 animate-spin" />
                          <span>{translateProgress}%</span>
                        </>
                      ) : (
                        <>
                          <Languages className="h-3 w-3" />
                          <span>Auto</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {translateError && (
                  <p className="text-[10px] text-rose-300 text-center px-1">
                    {translateError}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => subFileInputRef.current?.click()}
                  className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.14] px-2.5 py-1.5 text-xs font-medium text-white/90 transition-all"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload .srt / .vtt</span>
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Customize Header with Back & Reset */}
              <div className="flex items-center justify-between gap-2 px-2.5 py-2.5 border-b border-white/10 shrink-0">
                <button
                  type="button"
                  onClick={() => setSubMenuView("tracks")}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-white hover:text-white/80 transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Subtitles</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={resetSubPrefs}
                    className="text-[11px] text-neutral-400 hover:text-white px-2 py-0.5 rounded-full hover:bg-white/10 transition-colors"
                  >
                    Reset
                  </button>
                  {useMobileSheet && (
                    <button
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      aria-label="Close customize menu"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-neutral-300 hover:text-white transition-colors"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Customize Controls + Live Mini Preview */}
              <div className="flex-1 overflow-y-auto overscroll-contain p-2.5 space-y-3">
                <div
                  className={`rounded-xl bg-black/75 border border-white/10 px-2.5 py-2 min-h-[42px] flex items-center ${
                    subPrefs.align === "left"
                      ? "justify-start text-left"
                      : subPrefs.align === "right"
                      ? "justify-end text-right"
                      : "justify-center text-center"
                  }`}
                >
                  <span
                    className="inline-block rounded-md px-2 py-0.5 font-medium leading-snug"
                    style={{
                      fontSize:
                        subPrefs.size === "sm"
                          ? "11px"
                          : subPrefs.size === "lg"
                          ? "15px"
                          : "13px",
                      backgroundColor: `rgba(0, 0, 0, ${subPrefs.bgOpacity})`,
                      color: subPrefs.color,
                      textShadow: "0 1px 2px rgba(0,0,0,0.9)",
                    }}
                  >
                    Sample subtitle
                  </span>
                </div>

                {/* Size */}
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Size</span>
                  <div className="flex gap-1">
                    {(
                      [
                        { v: "sm", label: "Small" },
                        { v: "md", label: "Medium" },
                        { v: "lg", label: "Large" },
                      ] as const
                    ).map((sz) => (
                      <button
                        key={sz.v}
                        type="button"
                        onClick={() => updateSubPrefs({ size: sz.v })}
                        className={`px-2 py-0.5 rounded-full transition-all ${
                          subPrefs.size === sz.v
                            ? "bg-white text-neutral-950 font-bold"
                            : "bg-white/10 text-neutral-300 hover:bg-white/15"
                        }`}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Color */}
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Color</span>
                  <div className="flex items-center gap-1.5">
                    {SUBTITLE_COLORS.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        title={c.label}
                        aria-label={`Subtitle color ${c.label}`}
                        onClick={() => updateSubPrefs({ color: c.value })}
                        className={`h-4 w-4 rounded-full transition-transform ${
                          subPrefs.color === c.value
                            ? "ring-2 ring-white ring-offset-1 ring-offset-[#0e0e15] scale-110"
                            : "opacity-80 hover:opacity-100 hover:scale-105"
                        }`}
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                </div>

                {/* Background */}
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Background</span>
                  <div className="flex gap-1">
                    {(
                      [
                        { v: "0", label: "None" },
                        { v: "0.5", label: "50%" },
                        { v: "0.85", label: "85%" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => updateSubPrefs({ bgOpacity: opt.v })}
                        className={`px-2 py-0.5 rounded-full transition-all ${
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

                {/* Align */}
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Align</span>
                  <div className="flex gap-1">
                    {(
                      [
                        { v: "left", label: "Left" },
                        { v: "center", label: "Center" },
                        { v: "right", label: "Right" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.v}
                        type="button"
                        onClick={() => updateSubPrefs({ align: opt.v })}
                        className={`px-2 py-0.5 rounded-full transition-all ${
                          subPrefs.align === opt.v
                            ? "bg-white text-neutral-950 font-bold"
                            : "bg-white/10 text-neutral-300 hover:bg-white/15"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Position */}
                <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-400">
                  <span className="shrink-0">Position</span>
                  <input
                    type="range"
                    min={0}
                    max={75}
                    step={5}
                    value={subPrefs.positionY}
                    onChange={(e) =>
                      updateSubPrefs({
                        positionY: Number(e.target.value),
                      })
                    }
                    aria-label="Subtitle vertical position"
                    className="w-24 accent-white cursor-pointer"
                  />
                  <span className="w-8 text-right tabular-nums text-neutral-300">
                    {subPrefs.positionY}%
                  </span>
                </div>

                {/* Sync */}
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>Sync</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setSubSyncOffset((s) =>
                          Math.round((s - 0.5) * 10) / 10
                        )
                      }
                      className="px-2 py-0.5 rounded-full bg-white/10 text-neutral-200 hover:bg-white/20"
                    >
                      -0.5s
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubSyncOffset(0)}
                      title="Reset sync offset"
                      className="min-w-[42px] text-center px-1.5 py-0.5 rounded-full bg-white/[0.06] text-white tabular-nums hover:bg-white/15"
                    >
                      {subSyncOffset > 0
                        ? `+${subSyncOffset.toFixed(1)}s`
                        : `${subSyncOffset.toFixed(1)}s`}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSubSyncOffset((s) =>
                          Math.round((s + 0.5) * 10) / 10
                        )
                      }
                      className="px-2 py-0.5 rounded-full bg-white/10 text-neutral-200 hover:bg-white/20"
                    >
                      +0.5s
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      );
    }

    if (openMenu === "speed" && !isLive) {
      return (
        <div
          className={`${GLASS_MENU_CLASS} p-1.5 space-y-0.5 ${
            useMobileSheet
              ? "w-full max-w-xs max-h-[60dvh] bg-[#111119]/95"
              : "pointer-events-auto w-32 max-h-[min(18rem,100%)]"
          }`}
        >
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              Speed
            </span>
            {useMobileSheet && (
              <button
                type="button"
                onClick={() => setOpenMenu(null)}
                aria-label="Close speed menu"
                className="flex h-5 w-5 items-center justify-center rounded-full bg-white/10 text-neutral-300"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          {PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              onClick={() => selectSpeed(rate)}
              className={`w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-all ${
                playbackRate === rate ? GLASS_ITEM_ACTIVE : GLASS_ITEM_IDLE
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>
      );
    }

    if (openMenu === "quality" && showQualityMenu) {
      return (
        <div
          className={`${GLASS_MENU_CLASS} p-1.5 space-y-0.5 ${
            useMobileSheet
              ? "w-full max-w-xs max-h-[60dvh] bg-[#111119]/95"
              : "pointer-events-auto w-44 max-h-[min(18rem,100%)]"
          }`}
        >
          <div className="flex items-center justify-between px-2.5 py-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              Quality
            </span>
            {useMobileSheet && (
              <button
                type="button"
                onClick={() => setOpenMenu(null)}
                aria-label="Close quality menu"
                className="flex h-5 w-5 items-center justify-center rounded-full bg-white/10 text-neutral-300"
              >
                <X className="h-3 w-3" />
              </button>
            )}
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
                    <span className="truncate">{q.quality || q.label}</span>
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
      );
    }

    return null;
  };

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
        if (isPlaying && !openMenu) {
          setShowControls(false);
          setOpenMenu(null);
        }
      }}
      className={`mz-player-container relative h-full w-full bg-black select-none group ${
        isFullscreen ? "overflow-hidden" : ""
      } ${!showControls && isPlaying ? "cursor-none" : ""}`}
    >
      {/* Dynamic WebVTT cue styling (fallback for iOS native fullscreen) + fullscreen sizing */}
      <style>{`
        .mz-custom-video::cue {
          font-size: ${SUBTITLE_FONT_SIZES_FULLSCREEN[subPrefs.size]};
          background-color: rgba(0, 0, 0, ${subPrefs.bgOpacity});
          color: ${subPrefs.color};
          text-shadow: 0 1px 3px rgba(0, 0, 0, 0.92);
          line-height: 1.4;
          white-space: pre-line;
        }
        .mz-player-container:fullscreen,
        .mz-player-container:-webkit-full-screen {
          width: 100% !important;
          height: 100% !important;
          border-radius: 0 !important;
        }
      `}</style>

      <video
        ref={videoRef}
        playsInline
        crossOrigin="anonymous"
        onClick={handleVideoClick}
        onDoubleClick={handleVideoDoubleClick}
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
          if (v.currentTime > 5) {
            latestTimeRef.current = v.currentTime;
          }
          if (Number.isFinite(v.duration) && v.duration > 0) {
            latestDurationRef.current = v.duration;
          }
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1));
          }
          if (mediaKey && !isLive) {
            const now = Date.now();
            if (now - lastSavedAtRef.current >= 2000) {
              lastSavedAtRef.current = now;
              writeSavedProgress(mediaKey, v.currentTime, v.duration);
            }
          }
          if (activeSubIndex >= 0 && !isNativeVideoFs) {
            updateActiveCueText(v.textTracks[activeSubIndex]);
          }
        }}
        onSeeked={() => {
          const v = videoRef.current;
          if (!v) return;
          if (activeSubIndex >= 0 && !isNativeVideoFs) {
            updateActiveCueText(v.textTracks[activeSubIndex]);
          }
          if (!mediaKey || isLive) return;
          latestTimeRef.current = v.currentTime;
          writeSavedProgress(mediaKey, v.currentTime, v.duration);
        }}
        onDurationChange={() => {
          const v = videoRef.current;
          if (v && Number.isFinite(v.duration)) {
            setDuration(v.duration);
          }
        }}
        className={`mz-custom-video h-full w-full object-contain ${
          !showControls && isPlaying ? "cursor-none" : "cursor-pointer"
        }`}
      >
        {allSubtitles.map((sub, i) => (
          <track
            key={`${sub.url}-${i}`}
            kind="subtitles"
            src={sub.url}
            srcLang={sub.lang}
            label={sub.label}
            onLoad={() => syncTracksRef.current?.()}
          />
        ))}
      </video>

      {/* Custom responsive wrapped subtitle overlay */}
      {!isNativeVideoFs && activeSubIndex >= 0 && activeCueText && (
        <div
          aria-live="polite"
          className={`pointer-events-none absolute inset-x-0 z-10 flex px-3 sm:px-6 md:px-10 transition-[bottom] duration-200 ${
            subPrefs.align === "left"
              ? "justify-start text-left"
              : subPrefs.align === "right"
              ? "justify-end text-right"
              : "justify-center text-center"
          }`}
          style={{
            bottom: `min(85%, max(${subPrefs.positionY}%, ${
              showControls ? "4.5rem" : "0.75rem"
            }))`,
          }}
        >
          <span
            className="inline-block max-w-[92%] sm:max-w-[82%] rounded-lg px-2.5 py-1 sm:px-3.5 sm:py-1.5 font-medium leading-snug whitespace-pre-line break-words [overflow-wrap:anywhere]"
            style={{
              fontSize: isFullscreen
                ? SUBTITLE_FONT_SIZES_FULLSCREEN[subPrefs.size]
                : SUBTITLE_FONT_SIZES_INLINE[subPrefs.size],
              backgroundColor: `rgba(0, 0, 0, ${subPrefs.bgOpacity})`,
              color: subPrefs.color,
              textShadow:
                "0 1px 3px rgba(0, 0, 0, 0.95), 0 0 8px rgba(0, 0, 0, 0.75)",
            }}
          >
            {activeCueText}
          </span>
        </div>
      )}

      <input
        ref={subFileInputRef}
        type="file"
        accept=".vtt,.srt,text/vtt,application/x-subrip"
        onChange={handleSubtitleUpload}
        className="hidden"
        aria-label="Upload subtitle file"
      />

      {/* Liquid Glass ±10s Skip Feedback Ripple */}
      {skipFeedback && (
        <div
          key={skipFeedback.nonce}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 flex flex-col items-center justify-center gap-0.5 sm:gap-1 h-14 w-14 sm:h-20 sm:w-20 rounded-full bg-[#0e0e15]/70 backdrop-blur-2xl border border-white/20 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_16px_40px_-8px_rgba(0,0,0,0.85)] animate-ping-once ${
            skipFeedback.side === "left" ? "left-5 sm:left-14" : "right-5 sm:right-14"
          }`}
        >
          {skipFeedback.side === "left" ? (
            <RotateCcw className="h-4 w-4 sm:h-5 sm:w-5" />
          ) : (
            <RotateCw className="h-4 w-4 sm:h-5 sm:w-5" />
          )}
          <span className="text-[10px] sm:text-xs font-bold tracking-wide tabular-nums">
            {skipFeedback.label}
          </span>
        </div>
      )}

      {/* Resumed-from-timestamp Liquid Glass pill with Start Over option */}
      {resumedLabel && (
        <div className="absolute top-2 left-2 sm:top-3 sm:left-3 z-20 flex items-center gap-1.5 sm:gap-2 max-w-[calc(100%-1rem)] rounded-full bg-[#0e0e15]/80 backdrop-blur-xl border border-white/20 pl-2.5 sm:pl-3 pr-1.5 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_12px_32px_-8px_rgba(0,0,0,0.85)]">
          <span className="truncate">{resumedLabel}</span>
          <button
            type="button"
            onClick={() => {
              if (videoRef.current) {
                videoRef.current.currentTime = 0;
                latestTimeRef.current = 0;
                setCurrentTime(0);
              }
              if (mediaKey) clearSavedProgress(mediaKey);
              setResumedLabel(null);
            }}
            className="shrink-0 rounded-full bg-white/15 hover:bg-white/25 px-2 py-0.5 text-[10px] font-semibold text-white transition-colors"
          >
            Start Over
          </button>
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
          <span className="flex h-12 w-12 sm:h-16 sm:w-16 items-center justify-center rounded-full bg-black/60 backdrop-blur-md border border-white/30 text-white shadow-2xl hover:scale-105 transition-transform">
            <Play className="h-5 w-5 sm:h-7 sm:w-7 fill-white ml-0.5" />
          </span>
        </button>
      )}

      {/* Liquid Glass Bottom Controls Dock */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 px-1.5 sm:px-3.5 pb-1.5 sm:pb-3.5 pt-8 sm:pt-12 bg-gradient-to-t from-black/85 via-black/35 to-transparent transition-opacity duration-200 ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        <div className="rounded-xl sm:rounded-2xl bg-[#0e0e15]/68 backdrop-blur-2xl border border-white/[0.14] shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_16px_40px_-10px_rgba(0,0,0,0.85)] px-2 sm:px-3 py-1.5 sm:py-2">
        {/* Seek Bar with Liquid Glass Hover Timestamp Preview */}
        {!isLive && (
          <div
            className="relative mb-1 sm:mb-1.5 flex items-center h-5 sm:h-4 group/seek"
            onMouseMove={(e) => {
              if (!duration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(
                0,
                Math.min(1, (e.clientX - rect.left) / rect.width)
              );
              setHoverSeek({ pct: ratio * 100, time: ratio * duration });
            }}
            onMouseLeave={() => setHoverSeek(null)}
          >
            {hoverSeek && (
              <div
                className="pointer-events-none absolute -top-8 -translate-x-1/2 z-30 rounded-lg bg-[#0e0e15]/88 backdrop-blur-xl border border-white/20 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_8px_24px_-4px_rgba(0,0,0,0.9)]"
                style={{
                  left: `clamp(26px, ${hoverSeek.pct}%, calc(100% - 26px))`,
                }}
              >
                {formatTime(hoverSeek.time)}
              </div>
            )}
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

        <div className="flex items-center justify-between gap-1 sm:gap-2 text-white">
          {/* Left Controls */}
          <div className="flex items-center gap-0.5 sm:gap-2 min-w-0">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-full hover:bg-white/15 active:scale-95 transition-all"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5 sm:h-4 sm:w-4 fill-white" />
              ) : (
                <Play className="h-3.5 w-3.5 sm:h-4 sm:w-4 fill-white ml-0.5" />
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
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? "Unmute (M)" : "Mute (M)"}
                title="Mute / Unmute (M)"
                className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full hover:bg-white/15 active:scale-95 transition-all"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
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
              <span className="ml-0.5 sm:ml-1 inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-400/35 px-1.5 sm:px-2 py-0.5 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-rose-200 shrink-0">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                Live
              </span>
            ) : (
              <span className="ml-0.5 sm:ml-1 text-[10px] sm:text-xs font-medium text-white/85 tabular-nums whitespace-nowrap truncate">
                {formatTime(currentTime)}
                <span className="hidden min-[380px]:inline">
                  {" "}
                  / {formatTime(duration)}
                </span>
              </span>
            )}
          </div>

          {/* Right Controls: Subtitles + Upload + Style, Speed, Quality, Fullscreen */}
          <div className="relative flex items-center gap-0.5 sm:gap-1 shrink-0">
            {!isLive && (
              <button
                type="button"
                onClick={() => {
                  setSubMenuView("tracks");
                  setOpenMenu((m) => (m === "subs" ? null : "subs"));
                }}
                aria-label="Subtitles & appearance"
                title="Subtitles"
                className={`flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full active:scale-95 transition-all ${
                  openMenu === "subs" || activeSubIndex >= 0
                    ? "bg-white/20 text-white"
                    : "hover:bg-white/15 text-white/80"
                }`}
              >
                <Captions className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            )}

            {!isLive && (
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((m) => (m === "speed" ? null : "speed"))
                }
                aria-label="Playback speed"
                title="Playback speed"
                className={`flex h-7 sm:h-8 items-center gap-1 rounded-full px-1.5 sm:px-2.5 text-[10px] sm:text-[11px] font-semibold active:scale-95 transition-all ${
                  openMenu === "speed"
                    ? "bg-white/20 text-white border border-white/20"
                    : "text-white/85 hover:bg-white/15 border border-transparent"
                }`}
              >
                <FastForward className="hidden sm:block h-3.5 w-3.5" />
                <span>{playbackRate}x</span>
              </button>
            )}

            {showQualityMenu && (
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((m) => (m === "quality" ? null : "quality"))
                }
                aria-label="Video quality"
                title="Video quality"
                className={`flex h-7 sm:h-8 items-center gap-1 sm:gap-1.5 rounded-full px-1.5 sm:px-2.5 text-[10px] sm:text-[11px] font-semibold active:scale-95 transition-all ${
                  openMenu === "quality"
                    ? "bg-white/20 text-white border border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                    : "bg-white/[0.08] hover:bg-white/[0.16] text-white/90 border border-white/[0.12]"
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
                <span className="hidden min-[360px]:inline">
                  {activeQualityBadge}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              title="Fullscreen (F)"
              className="flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full hover:bg-white/15 active:scale-95 text-white/85 transition-all"
            >
              {isFullscreen ? (
                <Minimize className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              ) : (
                <Maximize className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              )}
            </button>
          </div>
        </div>
        </div>
      </div>

      {/* Desktop & Fullscreen Floating Menu (outside dock to avoid nested backdrop-blur & seek-bar overlap) */}
      {openMenu && !useMobileSheet && showControls && (
        <div
          className="pointer-events-none absolute top-2 sm:top-3 right-2 sm:right-3.5 left-2 sm:left-auto bottom-[4.35rem] sm:bottom-[5.25rem] z-30 flex flex-col items-end justify-end"
          onClick={(e) => e.stopPropagation()}
        >
          {renderActiveMenuContent()}
        </div>
      )}

      {/* Compact Mobile Portrait / PiP Sheet Portal (escapes aspect-video overflow-hidden) */}
      {openMenu &&
        useMobileSheet &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-3"
            onClick={(e) => {
              e.stopPropagation();
              setOpenMenu(null);
              bumpControls();
            }}
          >
            <div
              className="w-full flex justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              {renderActiveMenuContent()}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default CustomVideoPlayer;
