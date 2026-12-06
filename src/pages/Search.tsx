import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search as SearchIcon } from "lucide-react";
import toast from "react-hot-toast";
import axios from "../utils/axios";
import PersonCard from "../components/PersonCard";
import RecentSearches from "../components/RecentSearches";
import Thumbnail from "../components/Thumbnail";
import { LiquidSegmentedControl } from "../components/common/LiquidGlassControls";
import { Movie } from "../types/movie";
import { addRecentSearch } from "../utils/recentSearches";

type SearchType = "multi" | "movie" | "tv" | "anime" | "person";

type SearchResult = Movie & {
  profile_path?: string | null;
  known_for?: Movie[];
  original_language?: string;
  origin_country?: string[];
};

const ANIME_GENRE_ID = 16;

function isAnimeItem(item: SearchResult): boolean {
  const hasAnimation = Array.isArray(item.genre_ids)
    ? item.genre_ids.includes(ANIME_GENRE_ID)
    : false;
  if (!hasAnimation) return false;
  const isJapanese =
    item.original_language === "ja" ||
    (Array.isArray(item.origin_country) && item.origin_country.includes("JP"));
  return isJapanese;
}

interface ResultData {
  results: SearchResult[];
  page: number;
  totalPages: number;
  totalResults: number;
}

const TYPE_OPTIONS: { value: SearchType; label: string }[] = [
  { value: "multi", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "tv", label: "TV Shows" },
  { value: "anime", label: "Anime" },
  { value: "person", label: "People" },
];

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: CURRENT_YEAR - 1919 }, (_, i) =>
  String(CURRENT_YEAR + 1 - i)
);

const SELECT_CLASS =
  "h-10 rounded-full border border-white/10 bg-ink-800 px-3.5 text-xs sm:text-sm text-neutral-200 focus:border-white/30 focus:outline-none";

const CACHE_LIMIT = 30;
const resultsCache = new Map<string, ResultData>();

async function fetchResults(
  { query, companyId, type, year }: { query: string; companyId: string; type: SearchType; year: string },
  page: number,
  signal?: AbortSignal
): Promise<ResultData> {
  if (!companyId && type === "anime") {
    const [tvRes, movieRes] = await Promise.all([
      axios.get("/search/tv", {
        params: {
          query,
          page,
          include_adult: false,
          ...(year && { first_air_date_year: year }),
        },
        signal,
      }),
      axios.get("/search/movie", {
        params: {
          query,
          page,
          include_adult: false,
          ...(year && { primary_release_year: year }),
        },
        signal,
      }),
    ]);

    const tvItems: SearchResult[] = (tvRes.data.results || [])
      .filter(
        (item: SearchResult) =>
          (item.poster_path || item.backdrop_path) && isAnimeItem(item)
      )
      .map((item: SearchResult) => ({
        ...item,
        title: item.title || item.name || "Untitled",
        media_type: "tv",
      }));

    const movieItems: SearchResult[] = (movieRes.data.results || [])
      .filter(
        (item: SearchResult) =>
          (item.poster_path || item.backdrop_path) && isAnimeItem(item)
      )
      .map((item: SearchResult) => ({
        ...item,
        title: item.title || item.name || "Untitled",
        media_type: "movie",
      }));

    const combined = [...tvItems, ...movieItems].sort(
      (a, b) => (b.popularity || 0) - (a.popularity || 0)
    );

    return {
      page,
      totalPages: Math.max(
        tvRes.data.total_pages || 0,
        movieRes.data.total_pages || 0
      ),
      totalResults: combined.length,
      results: combined,
    };
  }

  const { data } = companyId
    ? await axios.get("/discover/movie", {
        params: { with_companies: companyId, sort_by: "popularity.desc", page },
        signal,
      })
    : await axios.get(`/search/${type}`, {
        params: {
          query,
          page,
          include_adult: false,
          ...(year && { [type === "tv" ? "first_air_date_year" : "primary_release_year"]: year }),
        },
        signal,
      });

  return {
    page,
    totalPages: data.total_pages || 0,
    totalResults: data.total_results || 0,
    results: (data.results || [])
      .filter(
        (item: SearchResult) =>
          item.poster_path || item.backdrop_path || item.profile_path
      )
      .map((item: SearchResult) => ({
        ...item,
        title: item.title || item.name || "Untitled",
        // Only the "All" search says what each result is
        media_type: item.media_type || (companyId ? "movie" : type),
      })),
  };
}

function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = (searchParams.get("q") || "").trim();
  const companyId = searchParams.get("company") || "";
  const type =
    TYPE_OPTIONS.find(({ value }) => value === searchParams.get("type"))?.value ??
    "multi";
  const isTitleSearch = type === "movie" || type === "tv" || type === "anime";
  const year = isTitleSearch ? searchParams.get("year") || "" : "";
  const minRating = isTitleSearch ? Number(searchParams.get("rating")) || 0 : 0;

  const cacheKey = [companyId, query, type, year].join("|");
  const hasSearch = Boolean(query || companyId);

  const [data, setData] = useState<ResultData | undefined>(() =>
    resultsCache.get(cacheKey)
  );
  const [loading, setLoading] = useState(hasSearch && !data);
  const [failed, setFailed] = useState(false);
  const [requestedPage, setRequestedPage] = useState(1);

  useEffect(() => {
    document.title = `${query ? `Search - ${query}` : "Search"} - MovieZone`;
    if (query) addRecentSearch(query);
  }, [query]);

  useEffect(() => {
    setRequestedPage(1);
    setData(resultsCache.get(cacheKey));
  }, [cacheKey]);

  useEffect(() => {
    const cached = resultsCache.get(cacheKey);
    setFailed(false);
    if (!hasSearch || (cached && cached.page >= requestedPage)) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const nextPage = (cached?.page ?? 0) + 1;
    setLoading(true);
    fetchResults({ query, companyId, type, year }, nextPage, controller.signal)
      .then((next) => {
        // Results can shift between pages while someone is loading more
        const merged = new Map(
          [...(cached?.results ?? []), ...next.results].map((item) => [
            `${item.media_type}-${item.id}`,
            item,
          ])
        );
        const nextData = { ...next, results: [...merged.values()] };
        if (resultsCache.size >= CACHE_LIMIT) {
          resultsCache.delete(resultsCache.keys().next().value!);
        }
        resultsCache.set(cacheKey, nextData);
        setData(nextData);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLoading(false);
        if (cached) {
          toast.error("Couldn't load more results");
          setRequestedPage(cached.page); // so Load More can be tried again
        }
      });
    return () => controller.abort();
  }, [cacheKey, requestedPage, hasSearch, query, companyId, type, year]);

  const setParam = (key: string, value: string) =>
    setSearchParams(
      (prev) => {
        if (value) prev.set(key, value);
        else prev.delete(key);
        return prev;
      },
      { replace: true }
    );

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = String(new FormData(e.currentTarget).get("q")).trim();
    if (next) setSearchParams({ q: next, ...(type !== "multi" && { type }) });
  };

  // shortcut: TMDB search has no rating filter, so this only filters the pages loaded so far
  const results = (data?.results ?? []).filter(
    (item) => !minRating || item.vote_average >= minRating
  );
  const hasMore = data && data.page < data.totalPages;

  return (
    <div className="mt-[68px] min-h-screen px-4 py-6 md:px-6 lg:px-8">
      <div className="mb-6 space-y-4">
        {companyId ? (
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            Productions{data ? `: ${data.totalResults.toLocaleString()}` : ""}
          </h1>
        ) : (
          <>
            <h1 className="sr-only">Search</h1>
            <form
              key={query}
              onSubmit={handleSubmit}
              role="search"
              className="flex max-w-2xl items-center gap-2 rounded-full bg-white/[0.07] pl-4 pr-1.5 ring-1 ring-white/10 focus-within:ring-white/30"
            >
              <SearchIcon className="h-5 w-5 shrink-0 text-white/60" />
              <input
                name="q"
                type="search"
                defaultValue={query}
                placeholder="Movies, shows, anime, people…"
                aria-label="Search movies, shows, anime and people"
                className="w-full min-w-0 bg-transparent px-1 py-3 text-base text-white placeholder-white/40 focus:outline-none"
              />
              <button type="submit" className="btn-primary h-9 px-4 text-sm">
                Search
              </button>
            </form>
            <div className="flex flex-wrap items-center gap-2">
              <LiquidSegmentedControl<SearchType>
                layoutId="search-type-lens"
                value={type}
                onChange={(value) => setParam("type", value === "multi" ? "" : value)}
                options={TYPE_OPTIONS}
              />
              {isTitleSearch && (
                <>
                  <select
                    aria-label="Year"
                    value={year}
                    onChange={(e) => setParam("year", e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="">Any year</option>
                    {YEARS.map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Minimum rating"
                    value={minRating || ""}
                    onChange={(e) => setParam("rating", e.target.value)}
                    className={SELECT_CLASS}
                  >
                    <option value="">Any rating</option>
                    {[9, 8, 7, 6, 5].map((value) => (
                      <option key={value} value={value}>
                        Rated {value}+
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {results.length > 0 || loading ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {results.map((result) =>
            result.media_type === "person" ? (
              <PersonCard
                key={`person-${result.id}`}
                person={{
                  id: result.id,
                  name: result.title,
                  profile_path: result.profile_path ?? null,
                }}
                subtitle={result.known_for
                  ?.map((item) => item.title || item.name)
                  .join(", ")}
              />
            ) : (
              <Thumbnail
                key={`${result.media_type}-${result.id}`}
                movie={result}
                viewMode="grid"
              />
            )
          )}
          {loading &&
            Array.from({ length: 10 }).map((_, index) => (
              <div
                key={`loading-${index}`}
                className="aspect-[2/3] w-full rounded-[20px] bg-white/[0.04] ring-1 ring-white/10 animate-pulse"
              />
            ))}
        </div>
      ) : (
        <div className="glass-panel mx-auto my-12 max-w-md space-y-3 rounded-[28px] p-8 text-center sm:p-10">
          <div className="glass-chip mx-auto flex h-14 w-14 items-center justify-center rounded-full">
            <SearchIcon className="h-6 w-6 text-white/70" />
          </div>
          <h2 className="font-display text-lg font-semibold text-white sm:text-xl">
            {failed
              ? "Search isn't working right now"
              : companyId
                ? "No productions available"
                : query
                  ? `Nothing matched "${query}"`
                  : "Start a search"}
          </h2>
          <p className="text-sm text-neutral-400">
            {failed
              ? "Please try again in a moment."
              : minRating || year
                ? "Try a different year or a lower rating."
                : "Try another movie, series or person."}
          </p>
          {!query && !companyId && <RecentSearches />}
        </div>
      )}

      {hasMore && !loading && (
        <div className="mt-8 flex justify-center">
          <button
            type="button"
            className="btn-glass px-7 py-3 text-sm"
            onClick={() => setRequestedPage(data.page + 1)}
          >
            Load More
          </button>
        </div>
      )}
    </div>
  );
}

export default Search;
