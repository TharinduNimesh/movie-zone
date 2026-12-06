import { startTransition, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { Movie } from "../types/movie";
import { useVideoModal } from "../context/VideoModalContext";
import { useWatchHistory } from "../hooks/useWatchHistory";
import { InfoHero } from "../components/info/InfoHero";
import { InfoDetails } from "../components/info/InfoDetails";
import { LoadingSkeleton } from "../components/info/skeleton";
import { RatingModal } from "../components/RatingModal";
import { CastSection } from "../components/info/CastSection";
import { DownloadSection } from "../components/info/DownloadSection";
import Row from "../components/Row";
import { getStreamSources } from "../utils/streamSources";
import {
  fetchDirectStreams,
  getCachedDirectStreams,
} from "../utils/streamAggregator";
import { isInList, subscribeToList } from "../utils/localList";
import { selectBestShortVideo } from "../utils/clipsApi";

const INFO_CACHE_MAX = 30;

const infoContentCache = new Map<
  string,
  { content: Movie; trailer: string | null }
>();

function setInfoContentCache(
  key: string,
  value: { content: Movie; trailer: string | null }
) {
  if (infoContentCache.has(key)) {
    infoContentCache.delete(key);
  } else if (infoContentCache.size >= INFO_CACHE_MAX) {
    const oldestKey = infoContentCache.keys().next().value;
    if (oldestKey !== undefined) {
      infoContentCache.delete(oldestKey);
    }
  }
  infoContentCache.set(key, value);
}

function Info() {
  const { type, id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { openModal } = useVideoModal();
  const { watchHistory, addToWatchHistory } = useWatchHistory();
  const lastWatched = watchHistory.find(
    (item) => item.id === id && item.mediaType === type
  );
  const cacheKey = type && id ? `${type}:${id}` : "";
  const cachedEntry = cacheKey ? infoContentCache.get(cacheKey) : undefined;

  const [content, setContent] = useState<Movie | null>(
    cachedEntry?.content ?? null
  );
  const [trailer, setTrailer] = useState<string | null>(
    cachedEntry?.trailer ?? null
  );
  const [loading, setLoading] = useState(!cachedEntry);
  const [error, setError] = useState<string | null>(null);
  const [itemsPerPage] = useState<number>(5);
  const [isInMyList, setIsInMyList] = useState<boolean>(() =>
    cachedEntry ? isInList(cachedEntry.content.id) : false
  );
  const [showRatingModal, setShowRatingModal] = useState(false);

  const numberParam = (key: string) =>
    Math.max(0, parseInt(searchParams.get(key) || "", 10) || 0);
  // Without a page in the URL the episode list opens where the active episode is
  const currentPage = numberParam("page") || null;
  const selectedSeason = numberParam("season") || lastWatched?.season || 1;
  const linkedEpisode = numberParam("episode");
  const resumeEpisode =
    (lastWatched?.season === selectedSeason && lastWatched.episode) || 0;
  const activeEpisode = linkedEpisode || resumeEpisode;
  const episodeToPlay = activeEpisode || 1;

  let watchLabel = type === "tv" ? "Watch Show" : "Watch Movie";
  if (type === "tv" && (activeEpisode || selectedSeason > 1)) {
    const verb = activeEpisode && activeEpisode === resumeEpisode ? "Continue" : "Watch";
    watchLabel = `${verb} S${selectedSeason} E${episodeToPlay}`;
  }

  const setCurrentPage = useCallback(
    (page: number) => {
      const safePage = Math.max(1, page);
      startTransition(() => {
        setSearchParams(
          (prev) => {
            if (prev.get("page") === String(safePage)) return prev;
            const next = new URLSearchParams(prev);
            next.set("page", String(safePage));
            next.delete("episode");
            return next;
          },
          { replace: true }
        );
      });
    },
    [setSearchParams]
  );

  const setSelectedSeason = useCallback(
    (season: number) => {
      const safeSeason = Math.max(1, season);
      startTransition(() => {
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("season", String(safeSeason));
            next.delete("page");
            next.delete("episode");
            return next;
          },
          { replace: true }
        );
      });
    },
    [setSearchParams]
  );

  // Fetch content details
  useEffect(() => {
    const controller = new AbortController();
    let redirectTimer: ReturnType<typeof setTimeout> | undefined;

    const fetchContent = async () => {
      if (!id || !type) {
        navigate("/");
        return;
      }

      const key = `${type}:${id}`;
      const existing = infoContentCache.get(key);
      if (existing) {
        setContent(existing.content);
        setTrailer(existing.trailer);
        setLoading(false);
        setError(null);
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const response = await fetch(
          `https://api.themoviedb.org/3/${type}/${id}?api_key=${
            import.meta.env.VITE_TMDB_API_KEY
          }&append_to_response=videos,credits,external_ids`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error("Content not found");
        }

        const data = await response.json();
        if (controller.signal.aborted) return;

        let bestBackdrop = data.backdrop_path;

        // Only titles without a main backdrop need the (large) images payload
        if (!bestBackdrop) {
          const images = await fetch(
            `https://api.themoviedb.org/3/${type}/${id}/images?api_key=${
              import.meta.env.VITE_TMDB_API_KEY
            }`,
            { signal: controller.signal }
          )
            .then((res) => (res.ok ? res.json() : null))
            .catch(() => null);
          if (controller.signal.aborted) return;

          const backdrops: { file_path: string; vote_average?: number }[] =
            images?.backdrops ?? [];
          bestBackdrop =
            backdrops.sort(
              (a, b) => (b.vote_average || 0) - (a.vote_average || 0)
            )[0]?.file_path ?? null;
        }

        const transformedContent: Movie = {
          ...data,
          title: type === "tv" ? data.name : data.title,
          media_type: type,
          release_date: type === "tv" ? data.first_air_date : data.release_date,
          imdb_id: data.external_ids?.imdb_id || null,
          backdrop_path: bestBackdrop,
        };

        const foundVideo = selectBestShortVideo(data.videos?.results);
        const trailerKey = foundVideo ? foundVideo.key : null;

        setInfoContentCache(key, {
          content: transformedContent,
          trailer: trailerKey,
        });

        setContent(transformedContent);
        setTrailer(trailerKey);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error("Error fetching content:", err);
        setError("Failed to load content");
        redirectTimer = setTimeout(() => navigate("/"), 2000);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    fetchContent();

    return () => {
      controller.abort();
      if (redirectTimer !== undefined) {
        clearTimeout(redirectTimer);
      }
    };
  }, [id, type, navigate]);

  // Check if title is in localStorage watchlist and stay in sync
  useEffect(() => {
    const contentId = content?.id;
    if (contentId == null) return;
    const syncListState = () => {
      setIsInMyList(isInList(contentId));
    };
    syncListState();
    return subscribeToList(syncListState);
  }, [content?.id]);

  const videoSourceOptions = useMemo(() => {
    if (!content?.id) return [];
    return getStreamSources(
      content.id,
      content.media_type === "tv"
        ? { season: selectedSeason, episode: episodeToPlay }
        : undefined
    );
  }, [content?.id, content?.media_type, selectedSeason, episodeToPlay]);

  // Prefetch direct ad-free stream in the background while user views the Info page
  useEffect(() => {
    if (!content?.id) return;
    const isTv = content.media_type === "tv";
    const relYear =
      (content.release_date || content.first_air_date || "").slice(0, 4) ||
      undefined;
    const controller = new AbortController();
    fetchDirectStreams(
      {
        tmdbId: content.id,
        imdbId: content.imdb_id,
        title: content.title || content.name || undefined,
        year: relYear,
        type: isTv ? "tv" : "movie",
        season: isTv ? selectedSeason : undefined,
        episode: isTv ? episodeToPlay : undefined,
      },
      controller.signal
    ).catch(() => {});
    return () => controller.abort();
  }, [
    content?.id,
    content?.imdb_id,
    content?.title,
    content?.name,
    content?.release_date,
    content?.first_air_date,
    content?.media_type,
    selectedSeason,
    episodeToPlay,
  ]);

  const handlePlayClick = useCallback(
    (sourceType?: string) => {
      if (!content || !videoSourceOptions.length) return;

      const isTv = content.media_type === "tv";
      const relYear =
        (content.release_date || content.first_air_date || "").slice(0, 4) ||
        undefined;
      const mediaMeta = {
        tmdbId: content.id,
        imdbId: content.imdb_id,
        title: content.title || content.name || undefined,
        year: relYear,
        type: (isTv ? "tv" : "movie") as "tv" | "movie",
        season: isTv ? selectedSeason : undefined,
        episode: isTv ? episodeToPlay : undefined,
      };

      const cachedDirect =
        !sourceType || sourceType === "direct"
          ? getCachedDirectStreams(mediaMeta)
          : null;

      if (cachedDirect && cachedDirect.sources.length > 0) {
        const directOptions = cachedDirect.sources.map((src) => ({
          key: `direct-${src.id}`,
          name: src.label,
          url: src.url,
          provider: src.provider,
          streamType: src.type,
          quality: src.quality,
        }));
        openModal(directOptions[0].url, {
          title: content.title || content.name || "Now Playing",
          sources: [...directOptions, ...videoSourceOptions],
          activeSourceKey: directOptions[0].key,
          subtitles: cachedDirect.subtitles,
          mediaMeta,
        });
      } else {
        const chosen =
          videoSourceOptions.find((s) => s.key === sourceType) ||
          videoSourceOptions[0];

        openModal(chosen.url, {
          title: content.title || content.name || "Now Playing",
          sources: videoSourceOptions,
          activeSourceKey: chosen.key,
          mediaMeta,
        });
      }

      addToWatchHistory({
        id: content.id,
        title: content.title || content.name || "Untitled",
        poster_path: content.poster_path || "",
        media_type: isTv ? "tv" : "movie",
        season: isTv ? selectedSeason : undefined,
        episode: isTv ? episodeToPlay : undefined,
      });
    },
    [
      content,
      videoSourceOptions,
      openModal,
      addToWatchHistory,
      selectedSeason,
      episodeToPlay,
    ]
  );

  const handleWatch = useCallback(() => handlePlayClick(), [handlePlayClick]);

  // UI Render Logic
  if (loading) {
    return <LoadingSkeleton />;
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-screen text-white">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-4">{error}</h1>
          <p>Redirecting to home...</p>
        </div>
      </div>
    );
  }

  if (!content) return null;

  return (
    <>
      {/* Previews and structured data come from functions/info, which crawlers can read */}
      <Helmet>
        <title>{`${content.title} - MovieZone`}</title>
      </Helmet>

      <div className="relative min-h-screen">
      {/* Hero Section */}
      <InfoHero
        content={content}
        trailer={trailer}
        openModal={openModal}
        handleWatch={handleWatch}
        watchLabel={watchLabel}
        handlePlayClick={handlePlayClick}
        isInMyList={isInMyList}
        setShowRatingModal={setShowRatingModal}
        navigate={navigate}
        type={type}
      />
      {/* Details Section */}
      <div className="relative z-10 px-4 py-10 md:px-8 lg:px-16">
        <div className="max-w-6xl mx-auto space-y-12">
          {/* Download Section */}
          <DownloadSection
            type={type}
            content={content}
            currentPage={currentPage}
            setCurrentPage={setCurrentPage}
            itemsPerPage={itemsPerPage}
            selectedSeason={selectedSeason}
            setSelectedSeason={setSelectedSeason}
            activeEpisode={activeEpisode}
          />

          {/* Cast Section */}
          {content.credits?.cast && content.credits.cast.length > 0 && (
            <CastSection cast={content.credits.cast} />
          )}

          {/* Additional Info */}
          <InfoDetails content={content} />
        </div>
      </div>

      {content.belongs_to_collection && (
        <Row
          title={content.belongs_to_collection.name}
          fetchUrl={`/collection/${content.belongs_to_collection.id}`}
        />
      )}
      <Row title="More like this" fetchUrl={`/${type}/${id}/recommendations`} />
      {/* Rating Modal */}
      {content && (
        <RatingModal
          isOpen={showRatingModal}
          onClose={() => setShowRatingModal(false)}
          mediaTitle={content.title}
          mediaId={content.id.toString()}
          mediaType={content.media_type || (type as string)}
        />
      )}
      </div>
    </>
  );
}

export default Info;
