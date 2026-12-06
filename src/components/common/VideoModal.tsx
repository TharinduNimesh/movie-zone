import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  X,
  GripHorizontal,
  RotateCw,
  Server,
  Film,
  ArrowRight,
  Radio,
  AlertCircle,
} from "lucide-react";
import {
  useVideoModalActions,
  useVideoModalState,
} from "../../context/VideoModalContext";
import { LIQUID_LENS_CLASS } from "./LiquidGlassControls";
import {
  extractYouTubeId,
  getYouTubePosterUrl,
  preconnectOrigin,
} from "../../utils/streamPreconnect";
import { isLowRamOrReducedMotion } from "../../utils/downloadCache";
import {
  fetchDirectStreams,
  isDirectStreamUrl,
} from "../../utils/streamAggregator";
import CustomVideoPlayer from "./CustomVideoPlayer";

interface DragPosition {
  right: number;
  bottom: number;
}

const EDGE_PADDING = 24;
const PIP_WIDTH = 336;
const PIP_HEIGHT = 224;
const IFRAME_MOUNT_DELAY_MS = 110;
const SLOW_STREAM_HINT_MS = 5500;

const VideoModal: React.FC = () => {
  const {
    isOpen,
    embedUrl,
    title,
    sources,
    activeSourceKey,
    kind,
    subtitles,
    mediaMeta,
  } = useVideoModalState();
  const { selectSource, applyDirectStreams, closeModal } =
    useVideoModalActions();

  const [isMinimized, setIsMinimized] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [iframeMounted, setIframeMounted] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [isSlowStream, setIsSlowStream] = useState(false);
  const [hlsError, setHlsError] = useState<string | null>(null);
  const [isResolvingDirect, setIsResolvingDirect] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [position, setPosition] = useState<DragPosition>(() => ({
    right: EDGE_PADDING,
    bottom:
      typeof window !== "undefined" && window.innerWidth < 1024
        ? 132
        : EDGE_PADDING,
  }));

  const modalRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number>(0);
  const wasOpenRef = useRef(false);
  const dragRef = useRef({
    startX: 0,
    startY: 0,
    startRight: 0,
    startBottom: 0,
    currentRight: EDGE_PADDING,
    currentBottom: EDGE_PADDING,
  });

  const reduceMotion = isLowRamOrReducedMotion();
  const activeSourceObj = useMemo(
    () => sources.find((s) => s.key === activeSourceKey || s.url === embedUrl),
    [sources, activeSourceKey, embedUrl]
  );
  const isDirectStream = useMemo(
    () =>
      activeSourceObj?.streamType === "hls" ||
      activeSourceObj?.streamType === "mp4" ||
      isDirectStreamUrl(embedUrl),
    [activeSourceObj?.streamType, embedUrl]
  );
  const directStreamType: "hls" | "mp4" =
    activeSourceObj?.streamType === "mp4" || /\.mp4(\?.*)?$/i.test(embedUrl.trim())
      ? "mp4"
      : "hls";
  const youtubeId = useMemo(
    () => (kind === "trailer" ? extractYouTubeId(embedUrl) : null),
    [kind, embedUrl]
  );
  const trailerPosterUrl = useMemo(
    () => (youtubeId ? getYouTubePosterUrl(youtubeId) : null),
    [youtubeId]
  );

  const directSources = useMemo(
    () =>
      sources.filter(
        (s) =>
          s.streamType === "hls" ||
          s.streamType === "mp4" ||
          isDirectStreamUrl(s.url)
      ),
    [sources]
  );

  // Group direct sources by provider (e.g. Direct 1 = Auto HLS, Direct 2 = Selectable HD qualities)
  // so users can switch between Auto HLS and manual quality selection, while keeping quality options inside CustomVideoPlayer.
  const directGroups = useMemo(() => {
    const map = new Map<string, typeof directSources>();
    for (const src of directSources) {
      const groupKey = src.provider || "direct";
      const list = map.get(groupKey);
      if (list) list.push(src);
      else map.set(groupKey, [src]);
    }
    return [...map.entries()];
  }, [directSources]);

  const activeDirectGroupSources = useMemo(() => {
    if (directGroups.length === 0) return [];
    const found = directGroups.find(([, list]) =>
      list.some((s) => s.key === activeSourceKey || s.url === embedUrl)
    );
    return found ? found[1] : directGroups[0][1];
  }, [directGroups, activeSourceKey, embedUrl]);

  const serverBarSources = useMemo(() => {
    if (isResolvingDirect && directSources.length === 0) {
      return [
        {
          key: "__direct-loading__",
          name: "Direct…",
          url: "",
          streamType: "hls" as const,
        },
        ...sources,
      ];
    }
    if (directGroups.length === 0) return sources;

    const embedFallbacks = sources.filter(
      (s) => !directSources.some((d) => d.key === s.key)
    );

    const directTabs = directGroups.map(([, list], idx) => {
      const activeInGroup =
        list.find((s) => s.key === activeSourceKey || s.url === embedUrl) ||
        list[0];
      const hasMultiQualities = list.length > 1;
      const hasSpecificQuality =
        Boolean(activeInGroup.quality) &&
        !/^auto$/i.test(activeInGroup.quality || "");

      let label: string;
      if (directGroups.length === 1) {
        label = hasSpecificQuality
          ? `Direct · ${activeInGroup.quality}`
          : "Direct";
      } else if (hasMultiQualities) {
        label = hasSpecificQuality
          ? `Direct ${idx + 1} · ${activeInGroup.quality}`
          : `Direct ${idx + 1} (HD)`;
      } else {
        label = `Direct ${idx + 1} (Auto)`;
      }

      return {
        ...activeInGroup,
        name: label,
      };
    });

    return [...directTabs, ...embedFallbacks];
  }, [sources, directSources, directGroups, activeSourceKey, embedUrl, isResolvingDirect]);

  const handleSelectQualitySource = useCallback(
    (key: string) => {
      const target = directSources.find((s) => s.key === key);
      if (target) selectSource(target);
    },
    [directSources, selectSource]
  );

  // Determine the next fallback server for slow-stream quick switching
  const nextSource = useMemo(() => {
    if (serverBarSources.length <= 1) return null;
    const currentIdx = serverBarSources.findIndex(
      (s) => s.key === activeSourceKey || s.url === embedUrl
    );
    const nextIdx =
      currentIdx >= 0 ? (currentIdx + 1) % serverBarSources.length : 1;
    return serverBarSources[nextIdx] || null;
  }, [serverBarSources, activeSourceKey, embedUrl]);

  // Defer iframe mount briefly on fresh modal open so the open animation stays
  // locked at 60-120fps without third-party embed scripts stalling the first frames.
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      setIframeMounted(false);
      setIframeLoaded(false);
      setIsSlowStream(false);
      setIsMinimized(false);
      setIsDragging(false);
      return;
    }

    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;

    if (!justOpened || reduceMotion) {
      setIframeMounted(true);
      return;
    }

    setIframeMounted(false);
    const timer = window.setTimeout(() => {
      setIframeMounted(true);
    }, IFRAME_MOUNT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, reduceMotion]);

  // Reset load state whenever stream URL or manual reload changes
  useEffect(() => {
    if (!isOpen) return;
    setIframeLoaded(false);
    setIsSlowStream(false);
    setHlsError(null);
    preconnectOrigin(embedUrl);
  }, [isOpen, embedUrl, reloadNonce]);

  // Query /api/media for direct ad-free HLS/MP4 sources first before falling back to iframe embeds
  useEffect(() => {
    if (!isOpen || !mediaMeta) {
      setIsResolvingDirect(false);
      return;
    }
    const controller = new AbortController();
    setIsResolvingDirect(true);

    fetchDirectStreams(
      { ...mediaMeta, title: mediaMeta.title || title || undefined },
      controller.signal
    )
      .then((res) => {
        if (controller.signal.aborted || res.sources.length === 0) return;
        const directOptions = res.sources.map((src) => ({
          key: `direct-${src.id}`,
          name: `${src.label}`,
          url: src.url,
          provider: src.provider,
          streamType: src.type,
          quality: src.quality,
        }));
        applyDirectStreams(directOptions, res.subtitles);
      })
      .catch(() => {
        // Fallback embeds remain active automatically
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsResolvingDirect(false);
        }
      });

    return () => controller.abort();
  }, [isOpen, mediaMeta, title, applyDirectStreams]);

  const handleDirectReady = useCallback(() => {
    setIframeLoaded(true);
    setHlsError(null);
  }, []);

  const handleDirectError = useCallback((message: string) => {
    setHlsError(message);
    setIframeLoaded(true);
  }, []);

  // Surface quick server-switch hint if an embed takes too long to respond
  useEffect(() => {
    if (!isOpen || !iframeMounted || iframeLoaded || sources.length <= 1) {
      setIsSlowStream(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setIsSlowStream(true);
    }, SLOW_STREAM_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, iframeMounted, iframeLoaded, sources.length, embedUrl, reloadNonce]);

  // Lock background page scroll cleanly (with scrollbar-width compensation) when expanded
  useEffect(() => {
    if (!isOpen || isMinimized || typeof document === "undefined") return;

    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
    };
  }, [isOpen, isMinimized]);

  const getPadding = useCallback(() => {
    return window.innerWidth < 640 ? 12 : EDGE_PADDING;
  }, []);

  const handleMinimize = useCallback(() => {
    setIsMinimized((prev) => {
      if (!prev) {
        const pad = getPadding();
        const bottomPad =
          window.innerWidth < 1024 ? Math.max(pad, 128) : pad;
        setPosition({ right: pad, bottom: bottomPad });
      }
      return !prev;
    });
  }, [getPadding]);

  const handleReloadStream = useCallback(() => {
    setIframeLoaded(false);
    setIsSlowStream(false);
    setReloadNonce((n) => n + 1);
  }, []);

  // Keyboard shortcuts: Esc (close), M (minimize/expand), R (reload)
  useEffect(() => {
    if (!isOpen) return;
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
      if (e.key === "Escape" && !isMinimized) {
        closeModal();
      } else if (
        (e.key === "m" || e.key === "M") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        handleMinimize();
      } else if (
        (e.key === "r" || e.key === "R") &&
        !isMinimized &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        handleReloadStream();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isMinimized, closeModal, handleMinimize, handleReloadStream]);

  // Keep PiP within bounds on viewport resize
  useEffect(() => {
    if (!isOpen || !isMinimized) return;
    const clampToViewport = () => {
      const pad = getPadding();
      const el = modalRef.current;
      const w = el?.offsetWidth || PIP_WIDTH;
      const h = el?.offsetHeight || PIP_HEIGHT;
      const maxRight = Math.max(pad, window.innerWidth - w - pad);
      const maxBottom = Math.max(pad, window.innerHeight - h - pad);
      setPosition((prev) => ({
        right: Math.min(Math.max(pad, prev.right), maxRight),
        bottom: Math.min(Math.max(pad, prev.bottom), maxBottom),
      }));
    };
    window.addEventListener("resize", clampToViewport, { passive: true });
    return () => window.removeEventListener("resize", clampToViewport);
  }, [isOpen, isMinimized, getPadding]);

  const preventScroll = useCallback((e: TouchEvent) => {
    e.preventDefault();
  }, []);

  const beginDrag = useCallback((clientX: number, clientY: number) => {
    const rect = modalRef.current?.getBoundingClientRect();
    if (!rect) return false;

    const startRight = window.innerWidth - rect.right;
    const startBottom = window.innerHeight - rect.bottom;

    dragRef.current = {
      startX: clientX,
      startY: clientY,
      startRight,
      startBottom,
      currentRight: startRight,
      currentBottom: startBottom,
    };

    setIsDragging(true);
    return true;
  }, []);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (!isMinimized) return;
      e.preventDefault();
      if (beginDrag(e.clientX, e.clientY)) {
        document.body.style.cursor = "grabbing";
      }
    },
    [isMinimized, beginDrag]
  );

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!isMinimized) return;
      const touch = e.touches[0];
      if (!touch) return;
      if (beginDrag(touch.clientX, touch.clientY)) {
        document.body.style.overflow = "hidden";
        document.addEventListener("touchmove", preventScroll, {
          passive: false,
        });
      }
    },
    [isMinimized, beginDrag, preventScroll]
  );

  // GPU-accelerated translate3d drag update (0 React re-renders during drag)
  const scheduleDragTransform = useCallback(
    (clientX: number, clientY: number) => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        const el = modalRef.current;
        if (!el) return;

        const padding = getPadding();
        const width = el.offsetWidth || PIP_WIDTH;
        const height = el.offsetHeight || PIP_HEIGHT;
        const maxRight = Math.max(padding, window.innerWidth - width - padding);
        const maxBottom = Math.max(
          padding,
          window.innerHeight - height - padding
        );

        const deltaX = clientX - dragRef.current.startX;
        const deltaY = clientY - dragRef.current.startY;

        const nextRight = Math.max(
          padding,
          Math.min(maxRight, dragRef.current.startRight - deltaX)
        );
        const nextBottom = Math.max(
          padding,
          Math.min(maxBottom, dragRef.current.startBottom - deltaY)
        );

        dragRef.current.currentRight = nextRight;
        dragRef.current.currentBottom = nextBottom;

        const tx = dragRef.current.startRight - nextRight;
        const ty = dragRef.current.startBottom - nextBottom;
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
      });
    },
    [getPadding]
  );

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isDragging) return;
      scheduleDragTransform(e.clientX, e.clientY);
    },
    [isDragging, scheduleDragTransform]
  );

  const handleTouchMove = useCallback(
    (e: TouchEvent) => {
      if (!isDragging) return;
      e.preventDefault();
      e.stopPropagation();
      const touch = e.touches[0];
      if (touch) {
        scheduleDragTransform(touch.clientX, touch.clientY);
      }
    },
    [isDragging, scheduleDragTransform]
  );

  const handleDragEnd = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (modalRef.current) {
      modalRef.current.style.transform = "";
    }
    setPosition({
      right: dragRef.current.currentRight,
      bottom: dragRef.current.currentBottom,
    });
    setIsDragging(false);
    document.body.style.cursor = "";
    document.body.style.overflow = "";
    document.removeEventListener("touchmove", preventScroll);
  }, [preventScroll]);

  useEffect(() => {
    if (!isDragging) return;
    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    window.addEventListener("mouseup", handleDragEnd);
    window.addEventListener("touchmove", handleTouchMove, { passive: false });
    window.addEventListener("touchend", handleDragEnd);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleDragEnd);
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleDragEnd);
      document.body.style.cursor = "";
      document.body.style.overflow = "";
      document.removeEventListener("touchmove", preventScroll);
    };
  }, [
    isDragging,
    handleMouseMove,
    handleDragEnd,
    handleTouchMove,
    preventScroll,
  ]);

  const openNewTab = useCallback(() => {
    if (!embedUrl) return;
    window.open(embedUrl, "_blank", "noopener,noreferrer");
    closeModal();
  }, [embedUrl, closeModal]);

  const isTrailer = kind === "trailer";
  const isLive = kind === "live";

  return (
    <AnimatePresence>
      {/* Theater backdrop when expanded (lightweight blur on desktop, solid smoked scrim on low-RAM/mobile) */}
      {isOpen && !isMinimized && (
        <motion.div
          key="video-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: [0.32, 0.72, 0, 1] }}
          onClick={closeModal}
          className={`fixed inset-0 z-50 will-change-[opacity] ${
            reduceMotion
              ? "bg-black/90"
              : "bg-black/80 lg:backdrop-blur-sm"
          }`}
        />
      )}

      {/* Player / Trailer Shell */}
      {isOpen && (
        <div
          key="video-modal-positioner"
          className={`fixed z-50 pointer-events-none ${
            isMinimized
              ? ""
              : "inset-0 flex items-center justify-center p-2.5 sm:p-6"
          }`}
          style={
            isMinimized
              ? {
                  right: `${position.right}px`,
                  bottom: `${position.bottom}px`,
                }
              : undefined
          }
        >
          <motion.div
            key="video-modal-shell"
            ref={modalRef}
            layout={!isDragging && !reduceMotion}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 10 }}
            transition={{
              duration: reduceMotion ? 0.14 : 0.26,
              ease: [0.32, 0.72, 0, 1],
              layout: {
                type: "spring",
                stiffness: 420,
                damping: 36,
                mass: 0.85,
              },
            }}
            className={`pointer-events-auto will-change-transform ${
              isMinimized
                ? "w-[310px] sm:w-[344px]"
                : "w-full max-w-[min(64rem,calc((100dvh-9rem)*16/9))]"
            }`}
            style={{
              touchAction: isMinimized ? "none" : undefined,
            }}
          >
            {/* Dark Liquid Glass Frame (avoids nested backdrop-filter over 60fps video iframe) */}
            <div
              className={`flex flex-col overflow-hidden bg-[#121217] border border-white/15 ${
                isMinimized
                  ? "rounded-[22px] p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_24px_60px_-12px_rgba(0,0,0,0.92)]"
                  : "rounded-[26px] p-2 sm:p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_28px_80px_-14px_rgba(0,0,0,0.95)]"
              }`}
            >
              {/* Top Frosted Control Strip */}
              <div
                onMouseDown={handleMouseDown}
                onTouchStart={handleTouchStart}
                className={`flex items-center justify-between gap-2 px-2.5 pb-2 pt-1 select-none ${
                  isMinimized ? "cursor-grab active:cursor-grabbing" : ""
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 transition-colors duration-300 ${
                      hlsError
                        ? "bg-rose-400"
                        : isLive && iframeLoaded
                        ? "bg-rose-500 animate-pulse"
                        : iframeLoaded
                        ? "bg-emerald-400"
                        : "bg-amber-400 animate-pulse"
                    }`}
                  />
                  {isLive && !isMinimized && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/35 text-[10px] font-bold uppercase tracking-wider text-rose-200 shrink-0">
                      <Radio className="w-2.5 h-2.5" />
                      Live
                    </span>
                  )}
                  {isTrailer && !isMinimized && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-semibold uppercase tracking-wider text-neutral-200 shrink-0">
                      <Film className="w-2.5 h-2.5" />
                      Trailer
                    </span>
                  )}
                  <span className="text-xs sm:text-[13px] font-medium tracking-wide text-neutral-100 truncate">
                    {isMinimized
                      ? title || (isTrailer ? "Trailer" : isLive ? "Live TV" : "Mini Player")
                      : title
                      ? isTrailer || isLive
                        ? title
                        : `Now Playing · ${title}`
                      : isTrailer
                      ? "Official Trailer"
                      : isLive
                      ? "Live Broadcast"
                      : "Now Playing"}
                  </span>
                </div>

                {isMinimized && (
                  <GripHorizontal className="h-4 w-4 text-white/30 shrink-0" />
                )}

                <div
                  className="flex items-center gap-1.5 shrink-0"
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={handleReloadStream}
                    title="Reload player (R)"
                    aria-label="Reload player"
                    className="glass-chip flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full text-neutral-300 hover:text-white hover:bg-white/15 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                  >
                    <RotateCw
                      className={`h-3.5 w-3.5 ${
                        !iframeLoaded ? "animate-spin" : ""
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={openNewTab}
                    title="Open in new tab"
                    aria-label="Open in new tab"
                    className="glass-chip flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full text-neutral-300 hover:text-white hover:bg-white/15 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleMinimize}
                    title={
                      isMinimized
                        ? "Expand player (M)"
                        : "Minimize to mini player (M)"
                    }
                    aria-label={
                      isMinimized ? "Expand player" : "Minimize player"
                    }
                    className="glass-chip flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full text-neutral-300 hover:text-white hover:bg-white/15 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                  >
                    {isMinimized ? (
                      <Maximize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Minimize2 className="h-3.5 w-3.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={closeModal}
                    title="Close player (Esc)"
                    aria-label="Close player"
                    className="glass-chip flex h-7 w-7 sm:h-8 sm:w-8 items-center justify-center rounded-full text-neutral-300 hover:text-white hover:bg-white/20 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/35"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Built-in Fast Liquid Glass Server Switcher Bar (when streaming a movie/episode) */}
              {!isMinimized && !isTrailer && serverBarSources.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar px-2 pb-2">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-400 pr-0.5 sm:pr-1 shrink-0">
                    <Server className="w-3 h-3" />
                    <span className="hidden sm:inline">Server</span>
                  </span>
                  <div className="inline-flex shrink-0 w-max items-center gap-1 p-0.5 rounded-full bg-white/[0.04] border border-white/10">
                    {serverBarSources.map((src) => {
                      const isDirectPlaceholder = src.key === "__direct-loading__";
                      const active = isResolvingDirect && directSources.length === 0
                        ? isDirectPlaceholder
                        : src.key === activeSourceKey || src.url === embedUrl;
                      return (
                        <button
                          key={src.key}
                          type="button"
                          disabled={isDirectPlaceholder}
                          onClick={() => {
                            if (isDirectPlaceholder) return;
                            setIsResolvingDirect(false);
                            selectSource(src);
                          }}
                          onMouseEnter={() => preconnectOrigin(src.url)}
                          onFocus={() => preconnectOrigin(src.url)}
                          className={`relative shrink-0 rounded-full px-3 py-1 text-[11px] sm:text-xs font-medium transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${
                            active
                              ? "text-white font-semibold"
                              : "text-neutral-400 hover:text-neutral-200"
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="player-server-lens"
                              transition={{
                                type: "spring",
                                stiffness: 520,
                                damping: 38,
                                mass: 0.72,
                              }}
                              className={LIQUID_LENS_CLASS}
                            />
                          )}
                          <span className="relative z-10">{src.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Video Frame */}
              <div
                className={`relative w-full aspect-video overflow-hidden bg-ink-950 ring-1 ring-white/10 ${
                  isMinimized ? "rounded-[16px]" : "rounded-[18px]"
                }`}
              >
                {/* Cinematic Loading Overlay (with instant YouTube poster preview for trailers) */}
                <AnimatePresence>
                  {!iframeLoaded && (
                    <motion.div
                      key="video-loading-stage"
                      initial={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
                      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-ink-950 overflow-hidden"
                    >
                      {trailerPosterUrl ? (
                        <>
                          <img
                            src={trailerPosterUrl}
                            alt=""
                            aria-hidden="true"
                            decoding="async"
                            className="absolute inset-0 h-full w-full object-cover scale-105 opacity-35 blur-md"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-ink-950/90 via-ink-950/55 to-ink-950/70" />
                        </>
                      ) : (
                        <div className="absolute inset-0 skeleton-shimmer opacity-45" />
                      )}

                      <div className="relative z-10 flex flex-col items-center gap-3 px-4 text-center">
                        <div className="flex items-center justify-center w-11 h-11 rounded-full bg-white/[0.08] border border-white/15 shadow-lg">
                          <div className="h-5 w-5 rounded-full border-2 border-white/20 border-t-white animate-spin" />
                        </div>

                        {!isMinimized && (
                          <div className="space-y-1">
                            <p className="text-xs sm:text-sm font-medium text-white">
                              {isTrailer
                                ? "Preparing trailer playback..."
                                : isLive
                                ? "Tuning into live broadcast..."
                                : isResolvingDirect && !isDirectStream
                                ? "Loading direct stream..."
                                : "Connecting to stream server..."}
                            </p>
                            <p className="text-[11px] sm:text-xs text-neutral-400">
                              {isTrailer
                                ? "Loading HD player from YouTube"
                                : isLive
                                ? "Buffering HLS live stream..."
                                : isResolvingDirect && !isDirectStream
                                ? "Preparing ad-free custom player"
                                : "If playback stalls, switch server above"}
                            </p>
                          </div>
                        )}

                        {!isMinimized && isSlowStream && nextSource && (
                          <motion.button
                            type="button"
                            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            onClick={() => selectSource(nextSource)}
                            className="btn-glass px-3.5 py-1.5 text-xs text-white mt-1"
                          >
                            <span>Try {nextSource.name}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </motion.button>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Deferred Stream / HLS Player Mount for zero open-animation jank */}
                {hlsError ? (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-ink-950/95 p-6 text-center">
                    <AlertCircle className="w-8 h-8 text-rose-400" />
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-white">
                        Stream Unavailable
                      </p>
                      <p className="text-xs text-neutral-400 max-w-sm">
                        {hlsError}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleReloadStream}
                        className="btn-glass px-4 py-1.5 text-xs"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        Retry
                      </button>
                      {nextSource && (
                        <button
                          type="button"
                          onClick={() => selectSource(nextSource)}
                          className="btn-primary px-4 py-1.5 text-xs"
                        >
                          Try {nextSource.name}
                        </button>
                      )}
                    </div>
                  </div>
                ) : iframeMounted && embedUrl && isDirectStream ? (
                  <CustomVideoPlayer
                    key={`${embedUrl}-${reloadNonce}`}
                    src={embedUrl}
                    streamType={directStreamType}
                    subtitles={subtitles}
                    qualitySources={activeDirectGroupSources.map((s) => ({
                      key: s.key,
                      label: s.name,
                      quality: s.quality,
                      streamType:
                        s.streamType === "mp4" || /\.mp4(\?.*)?$/i.test(s.url)
                          ? "mp4"
                          : "hls",
                    }))}
                    activeQualitySourceKey={activeSourceObj?.key}
                    onSelectQualitySource={handleSelectQualitySource}
                    isLive={isLive}
                    mediaKey={
                      mediaMeta
                        ? `${mediaMeta.type}:${mediaMeta.tmdbId}${
                            mediaMeta.season ? `:s${mediaMeta.season}e${mediaMeta.episode ?? 1}` : ""
                          }`
                        : undefined
                    }
                    onReady={handleDirectReady}
                    onFatalError={handleDirectError}
                  />
                ) : (
                  iframeMounted &&
                  embedUrl &&
                  !isResolvingDirect && (
                    <iframe
                      key={`${embedUrl}-${reloadNonce}`}
                      src={embedUrl}
                      title={
                        title ||
                        (isTrailer
                          ? "Trailer Player"
                          : isLive
                          ? "Live Broadcast"
                          : "Video Player")
                      }
                      className={`h-full w-full transition-opacity duration-300 ease-ios ${
                        iframeLoaded ? "opacity-100" : "opacity-0"
                      }`}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                      allowFullScreen
                      referrerPolicy="origin"
                      onLoad={() => setIframeLoaded(true)}
                    />
                  )
                )}

                {/* Prevent iframe from stealing pointer events while dragging PiP */}
                {isDragging && <div className="absolute inset-0 z-20" />}
              </div>

              {!isMinimized && !isTrailer && !isDirectStream && (
                <p className="px-2 pt-2 text-[11px] leading-relaxed text-neutral-400 sm:text-xs [@media(max-height:500px)]:hidden">
                  Not playing? Switch server above. Ads come from the video
                  server, so we can't remove them. An ad blocker like{" "}
                  <a
                    href="https://github.com/gorhill/uBlock#readme"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-neutral-200 underline hover:text-white"
                  >
                    uBlock Origin
                  </a>{" "}
                  or the{" "}
                  <a
                    href="https://brave.com/download/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-neutral-200 underline hover:text-white"
                  >
                    Brave browser
                  </a>{" "}
                  blocks most of them.
                </p>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default React.memo(VideoModal);
