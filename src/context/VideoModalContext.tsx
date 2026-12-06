import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  ReactNode,
} from "react";
import {
  buildYouTubeTrailerUrl,
  extractYouTubeId,
  preconnectOrigin,
} from "../utils/streamPreconnect";
import type {
  StreamLookupParams,
  SubtitleTrack,
} from "../utils/streamAggregator";

export interface VideoSourceOption {
  key: string;
  name: string;
  url: string;
  provider?: string;
  streamType?: "hls" | "mp4" | "iframe";
  quality?: string;
}

export interface OpenModalOptions {
  title?: string;
  sources?: VideoSourceOption[];
  activeSourceKey?: string;
  kind?: "stream" | "trailer" | "live";
  subtitles?: SubtitleTrack[];
  mediaMeta?: StreamLookupParams;
}

interface VideoModalState {
  isOpen: boolean;
  embedUrl: string;
  title: string;
  sources: VideoSourceOption[];
  activeSourceKey: string;
  kind: "stream" | "trailer" | "live";
  subtitles: SubtitleTrack[];
  mediaMeta?: StreamLookupParams;
}

interface VideoModalActions {
  openModal: (url: string, options?: OpenModalOptions) => void;
  selectSource: (source: VideoSourceOption) => void;
  applyDirectStreams: (
    directSources: VideoSourceOption[],
    subtitles: SubtitleTrack[]
  ) => void;
  closeModal: () => void;
}

const VideoModalStateContext = createContext<VideoModalState | undefined>(
  undefined
);
const VideoModalActionsContext = createContext<VideoModalActions | undefined>(
  undefined
);

export function VideoModalProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<VideoModalState>({
    isOpen: false,
    embedUrl: "",
    title: "",
    sources: [],
    activeSourceKey: "",
    kind: "stream",
    subtitles: [],
    mediaMeta: undefined,
  });

  const openModal = useCallback((url: string, options?: OpenModalOptions) => {
    const ytId = extractYouTubeId(url);
    const resolvedKind: "stream" | "trailer" | "live" =
      options?.kind ?? (ytId ? "trailer" : "stream");
    const resolvedUrl =
      resolvedKind === "trailer" && ytId ? buildYouTubeTrailerUrl(ytId) : url;

    // Warm the target embed origin immediately before iframe/video mounts
    preconnectOrigin(resolvedUrl);
    if (ytId) {
      preconnectOrigin("https://i.ytimg.com");
      preconnectOrigin("https://www.google.com");
    }

    setState({
      isOpen: true,
      embedUrl: resolvedUrl,
      title:
        options?.title ||
        (resolvedKind === "trailer"
          ? "Official Trailer"
          : resolvedKind === "live"
          ? "Live Broadcast"
          : ""),
      sources: options?.sources || [],
      activeSourceKey: options?.activeSourceKey || "",
      kind: resolvedKind,
      subtitles: options?.subtitles || [],
      mediaMeta: options?.mediaMeta,
    });
  }, []);

  const selectSource = useCallback((source: VideoSourceOption) => {
    preconnectOrigin(source.url);
    setState((prev) => ({
      ...prev,
      embedUrl: source.url,
      activeSourceKey: source.key,
    }));
  }, []);

  const applyDirectStreams = useCallback(
    (directSources: VideoSourceOption[], subtitles: SubtitleTrack[]) => {
      if (directSources.length === 0) return;
      setState((prev) => {
        if (!prev.isOpen) return prev;
        const existingUrls = new Set(prev.sources.map((s) => s.url));
        const fresh = directSources.filter((s) => !existingUrls.has(s.url));
        if (fresh.length === 0 && subtitles.length === 0) return prev;
        const merged = [...fresh, ...prev.sources];
        const primary = fresh[0];
        return {
          ...prev,
          sources: merged,
          subtitles: subtitles.length > 0 ? subtitles : prev.subtitles,
          ...(primary
            ? { embedUrl: primary.url, activeSourceKey: primary.key }
            : {}),
        };
      });
    },
    []
  );

  const closeModal = useCallback(() => {
    setState((prev) => (prev.isOpen ? { ...prev, isOpen: false } : prev));
  }, []);

  // Stable actions object — consumers that only call openModal NEVER re-render
  // when the modal opens, switches server, minimizes, or closes.
  const actions = useMemo<VideoModalActions>(
    () => ({
      openModal,
      selectSource,
      applyDirectStreams,
      closeModal,
    }),
    [openModal, selectSource, applyDirectStreams, closeModal]
  );

  return (
    <VideoModalActionsContext.Provider value={actions}>
      <VideoModalStateContext.Provider value={state}>
        {children}
      </VideoModalStateContext.Provider>
    </VideoModalActionsContext.Provider>
  );
}

/**
 * Subscribe ONLY to modal actions (openModal, selectSource, closeModal).
 * Causes zero re-renders when modal open/url state changes.
 */
export function useVideoModalActions(): VideoModalActions {
  const context = useContext(VideoModalActionsContext);
  if (context === undefined) {
    throw new Error(
      "useVideoModalActions must be used within a VideoModalProvider"
    );
  }
  return context;
}

/**
 * Subscribe to full modal state — intended for VideoModal itself.
 */
export function useVideoModalState(): VideoModalState {
  const context = useContext(VideoModalStateContext);
  if (context === undefined) {
    throw new Error(
      "useVideoModalState must be used within a VideoModalProvider"
    );
  }
  return context;
}

/**
 * Convenience hook for components that only trigger openModal/closeModal
 * without needing reactive modal state (prevents wasted re-renders).
 */
export function useVideoModal() {
  return useVideoModalActions();
}
