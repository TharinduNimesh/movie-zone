import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Dices, Film, Share2, Tv } from "lucide-react";
import toast from "react-hot-toast";
import axios from "../utils/axios";
import Thumbnail from "../components/Thumbnail";
import { Movie } from "../types/movie";
import ViewMode from "../components/common/ViewMode";
import Pagination from "../components/common/Pagination";
import FilterLayout from "../components/layout/FilterLayout";
import { LiquidSegmentedControl } from "../components/common/LiquidGlassControls";
import NoResults from "../components/common/NoResults";
import {
  buildDiscoverQuery,
  describeFilters,
  EMPTY_FILTERS,
  FilterOptions,
  filtersToParams,
  MediaType,
  parseFilters,
} from "../utils/discover";
import { shareLink } from "../utils/share";

const ITEMS_PER_PAGE = 20;
const SURPRISE_MAX_PAGES = 25;
const MAX_CACHE_ENTRIES = 30;

interface PageData {
  results: Movie[];
  totalResults: number;
}

const animePageCache = new Map<string, PageData>();

async function fetchAnimePage(
  type: MediaType,
  page: number,
  filters: FilterOptions,
  signal?: AbortSignal
): Promise<PageData> {
  const { params } = buildDiscoverQuery(type, page, filters);
  // Always query /discover so anime constraints (Animation + Japanese) are preserved
  const endpoint = `/discover/${type}`;

  const existingGenres = String(params.with_genres || "")
    .split(",")
    .filter(Boolean);
  if (!existingGenres.includes("16")) {
    existingGenres.unshift("16");
  }
  params.with_genres = existingGenres.join(",");

  if (!params.with_original_language) {
    params.with_original_language = "ja";
  }

  const { data } = await axios.get(endpoint, { params, signal });
  return {
    results: (data.results || [])
      .filter((item: Movie) => item.backdrop_path && item.poster_path)
      .map((item: Movie) => ({
        ...item,
        media_type: type,
        title: item.title || item.name,
        release_date: item.release_date || item.first_air_date,
      })),
    totalResults: Math.min(data.total_results || 0, 500 * ITEMS_PER_PAGE),
  };
}

function Anime() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const type: MediaType = searchParams.get("format") === "movie" ? "movie" : "tv";
  const currentPage = Math.max(
    1,
    parseInt(searchParams.get("page") || "1", 10) || 1
  );
  const viewMode = searchParams.get("view") === "list" ? "list" : "grid";

  const filterKey = filtersToParams(parseFilters(searchParams)).toString();
  const filters = useMemo(
    () => parseFilters(new URLSearchParams(filterKey)),
    [filterKey]
  );
  const cacheKey = `anime:${type}:${currentPage}:${filterKey}`;

  const [data, setData] = useState<PageData | undefined>(() =>
    animePageCache.get(cacheKey)
  );
  const [loading, setLoading] = useState(!data);
  const [error, setError] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState(false);

  const heading = type === "movie" ? "Anime Movies" : "Anime";
  const blurb =
    type === "movie"
      ? "Browse Japanese anime films by genre, year, rating, or streaming service."
      : "Explore trending anime series, complete season guides, and episode downloads.";
  const description = describeFilters(type, filters);
  const shareTitle = [heading, description || filters.tag]
    .filter(Boolean)
    .join(" · ");

  useEffect(() => {
    document.title = `${shareTitle} - MovieZone`;
  }, [shareTitle]);

  useEffect(() => {
    const cached = animePageCache.get(cacheKey);
    setError(null);
    if (cached) {
      setData(cached);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    fetchAnimePage(type, currentPage, filters, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        if (animePageCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = animePageCache.keys().next().value;
          if (oldestKey !== undefined) animePageCache.delete(oldestKey);
        }
        animePageCache.set(cacheKey, next);
        setData(next);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setData(undefined);
        setError(`Failed to load ${heading}. Please try again later.`);
        setLoading(false);
      });
    return () => controller.abort();
  }, [cacheKey, type, currentPage, filters, heading]);

  const applyFilters = (next: FilterOptions) => {
    const params = filtersToParams(next);
    if (type === "movie") params.set("format", "movie");
    if (viewMode === "list") params.set("view", "list");
    setSearchParams(params);
  };

  const handleFormatChange = (nextType: MediaType) => {
    const params = filtersToParams({ ...filters, genre: "" });
    if (nextType === "movie") params.set("format", "movie");
    if (viewMode === "list") params.set("view", "list");
    setSearchParams(params);
  };

  const handleViewModeChange = (mode: "grid" | "list") => {
    setSearchParams(
      (prev) => {
        prev.set("view", mode);
        return prev;
      },
      { replace: true }
    );
  };

  const handlePageChange = (page: number) => {
    setSearchParams((prev) => {
      prev.set("page", String(page));
      return prev;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSurprise = async () => {
    setIsPicking(true);
    try {
      const pages = Math.max(
        1,
        Math.min(
          Math.ceil((data?.totalResults ?? 0) / ITEMS_PER_PAGE),
          SURPRISE_MAX_PAGES
        )
      );
      const page = 1 + Math.floor(Math.random() * pages);
      const { results } = await fetchAnimePage(type, page, filters);
      const pool = results.length ? results : data?.results ?? [];
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (pick) navigate(`/info/${type}/${pick.id}`);
    } catch {
      toast.error("Couldn't pick an anime, try again");
    } finally {
      setIsPicking(false);
    }
  };

  const shareQuery = useMemo(() => {
    const params = filtersToParams(filters);
    if (type === "movie") params.set("format", "movie");
    return params.toString();
  }, [filters, type]);

  const results = data?.results ?? [];
  const gridClass =
    viewMode === "grid"
      ? "grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4"
      : "flex flex-col gap-4";

  return (
    <div className="mt-[68px] min-h-screen">
      <FilterLayout type={type} filters={filters} onFilterChange={applyFilters}>
        <div className="space-y-6 pb-8">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="pr-14 md:pr-0">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {heading}
              </h1>
              <p className="text-xs sm:text-sm text-neutral-400 mt-1">
                {description || blurb}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSurprise}
                disabled={isPicking || loading || results.length === 0}
                className="btn-glass h-10 px-4 text-xs sm:text-sm disabled:opacity-50"
              >
                <Dices className={`h-4 w-4 ${isPicking ? "animate-spin" : ""}`} />
                Surprise me
              </button>
              <button
                type="button"
                onClick={() =>
                  shareLink(
                    `${shareTitle} - MovieZone`,
                    `/anime${shareQuery && `?${shareQuery}`}`
                  )
                }
                className="btn-glass h-10 px-4 text-xs sm:text-sm"
              >
                <Share2 className="h-4 w-4" />
                Share
              </button>
              <ViewMode viewMode={viewMode} onViewChange={handleViewModeChange} />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="overflow-x-auto scrollbar-none -mx-1 px-1">
              <LiquidSegmentedControl<string>
                layoutId="anime-discovery-tag-lens"
                value={filters.tag}
                onChange={(tag) => applyFilters({ ...filters, tag })}
                options={[
                  { value: "", label: type === "movie" ? "All Films" : "All Anime" },
                  { value: "Trending Now", label: "Trending" },
                  { value: "New Releases", label: "New Releases" },
                  { value: "Popular", label: "Popular" },
                  { value: "Award Winners", label: "Top Rated" },
                ]}
                className="w-max"
              />
            </div>

            <LiquidSegmentedControl<MediaType>
              layoutId="anime-format-lens"
              value={type}
              onChange={handleFormatChange}
              options={[
                {
                  value: "tv",
                  label: "Series",
                  icon: <Tv className="w-3.5 h-3.5" />,
                },
                {
                  value: "movie",
                  label: "Movies",
                  icon: <Film className="w-3.5 h-3.5" />,
                },
              ]}
            />
          </div>

          <div className="min-h-[420px]">
            {loading ? (
              <div className={gridClass}>
                {[...Array(12)].map((_, index) => (
                  <div
                    key={index}
                    className={`glass-chip animate-pulse w-full rounded-[22px] ${
                      viewMode === "grid" ? "aspect-[2/3]" : "h-[200px]"
                    }`}
                  />
                ))}
              </div>
            ) : error ? (
              <div className="glass-chip border-amber-400/30 text-amber-200 px-4 py-3 rounded-[18px] text-sm">
                {error}
              </div>
            ) : results.length > 0 ? (
              <div className={gridClass}>
                {results.map((item) => (
                  <Thumbnail key={item.id} movie={item} viewMode={viewMode} />
                ))}
              </div>
            ) : (
              <NoResults
                description={description}
                onReset={() => applyFilters(EMPTY_FILTERS)}
              />
            )}
          </div>

          {!loading && results.length > 0 && (
            <Pagination
              currentPage={currentPage}
              totalItems={data?.totalResults ?? 0}
              itemsPerPage={ITEMS_PER_PAGE}
              onPageChange={handlePageChange}
            />
          )}
        </div>
      </FilterLayout>
    </div>
  );
}

export default Anime;
