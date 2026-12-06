import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate, useLocation } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  Clapperboard,
  FilmIcon,
  Heart,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { FaDiscord, FaTelegramPlane } from "react-icons/fa";
import { tmdbImage } from "@/utils/requests";
import { Movie } from "../types/movie";
import { MobileDock } from "./MobileDock";
import RecentSearches from "./RecentSearches";

interface SearchResult extends Movie {
  media_type: "movie" | "tv" | "person" | string;
  profile_path?: string | null;
}

interface CompanySuggestion {
  id: number;
  name: string;
  movie_count?: number;
}

const COMPANY_COUNT_CACHE_LIMIT = 200;
const companyCountCache = new Map<number, number>();

function setCachedCompanyCount(companyId: number, count: number) {
  if (companyCountCache.has(companyId)) {
    companyCountCache.delete(companyId);
  } else if (companyCountCache.size >= COMPANY_COUNT_CACHE_LIMIT) {
    const oldestKey = companyCountCache.keys().next().value;
    if (oldestKey !== undefined) {
      companyCountCache.delete(oldestKey);
    }
  }
  companyCountCache.set(companyId, count);
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}

function Header() {
  const [isScrolled, setIsScrolled] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [companySuggestions, setCompanySuggestions] = useState<CompanySuggestion[]>([]);
  const [searchTab, setSearchTab] = useState<"titles" | "companies">("titles");
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const navBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [navPill, setNavPill] = useState<{ left: number; width: number } | null>(
    null
  );
  const searchTabRef = useRef<"titles" | "companies">(searchTab);
  const companyQueryRef = useRef("");
  const navigate = useNavigate();
  const location = useLocation();

  const navigation = [
    { name: "Home", href: "/" },
    { name: "Movies", href: "/movies" },
    { name: "TV", href: "/tv" },
    { name: "Anime", href: "/anime" },
    { name: "Sports", href: "/sports" },
    { name: "My List", href: "/my-list" },
  ];

  const activeNavIndex = navigation.findIndex(
    (item) => item.href === location.pathname
  );

  // Measure pill using nav-local offsetLeft/offsetWidth (immune to window.scrollTo)
  useLayoutEffect(() => {
    const updatePill = () => {
      if (activeNavIndex < 0) {
        setNavPill(null);
        return;
      }
      const btn = navBtnRefs.current[activeNavIndex];
      if (!btn) {
        setNavPill(null);
        return;
      }
      setNavPill({ left: btn.offsetLeft, width: btn.offsetWidth });
    };

    updatePill();
    window.addEventListener("resize", updatePill, { passive: true });
    return () => window.removeEventListener("resize", updatePill);
  }, [activeNavIndex]);

  const isMoreActive =
    location.pathname === "/reels" ||
    location.pathname === "/upcoming" ||
    location.pathname === "/donate";

  useEffect(() => {
    setShowMoreMenu(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!showMoreMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowMoreMenu(false);
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [showMoreMenu]);

  useEffect(() => {
    searchTabRef.current = searchTab;
  }, [searchTab]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    let ticking = false;
    let rafId: number | null = null;
    let lastScrolled = window.scrollY > 24;
    if (lastScrolled) {
      setIsScrolled(true);
    }

    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const next = window.scrollY > 24;
        if (next !== lastScrolled) {
          lastScrolled = next;
          setIsScrolled(next);
        }
        ticking = false;
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const closeSearch = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    companyQueryRef.current = "";
    setShowSearch(false);
    setSearchTerm("");
    setSuggestions([]);
    setCompanySuggestions([]);
    setShowSuggestions(false);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchTerm) {
      navigate(`/search?q=${encodeURIComponent(searchTerm)}`);
      closeSearch();
    }
  };

  const fetchSuggestions = async (input: string, signal?: AbortSignal) => {
    const trimmed = input.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }

    try {
      const API_KEY = import.meta.env.VITE_TMDB_API_KEY;
      const response = await fetch(
        `https://api.themoviedb.org/3/search/multi?api_key=${API_KEY}&language=en-US&query=${encodeURIComponent(
          trimmed
        )}&page=1&include_adult=false`,
        { signal }
      );
      const data = await response.json();
      if (signal?.aborted) return;

      const filteredSuggestions = (data.results || []).filter(
        (item: SearchResult) =>
          item.backdrop_path || item.poster_path || item.profile_path
      );
      setSuggestions(filteredSuggestions);
    } catch (error) {
      if (isAbortError(error, signal)) return;
      console.error("Error fetching suggestions:", error);
    }
  };

  // Filter out companies with no productions and sort by most productions
  const getValidCompanySuggestions = async (
    companies: CompanySuggestion[],
    signal?: AbortSignal
  ): Promise<CompanySuggestion[]> => {
    const API_KEY = import.meta.env.VITE_TMDB_API_KEY;
    const resolved = await Promise.all(
      companies.slice(0, 8).map(
        async (
          company
        ): Promise<{ company: CompanySuggestion; count: number } | null> => {
          const cachedCount = companyCountCache.get(company.id);
        if (cachedCount !== undefined) {
          return cachedCount > 0
            ? {
                company: { ...company, movie_count: cachedCount },
                count: cachedCount,
              }
            : null;
        }

        const url = `https://api.themoviedb.org/3/discover/movie?api_key=${API_KEY}&with_companies=${company.id}&language=en-US&page=1`;
        try {
          const response = await fetch(url, { signal });
          if (!response.ok) return null;
          const data = await response.json();
          if (signal?.aborted) return null;

          const count =
            data.results && data.results.length > 0
              ? data.total_results || data.results.length
              : 0;
          setCachedCompanyCount(company.id, count);
          if (count > 0) {
            return {
              company: { ...company, movie_count: count },
              count,
            };
          }
        } catch (error) {
          if (isAbortError(error, signal)) {
            throw error;
          }
          // skip companies that fail to load
        }
        return null;
      })
    );

    const companyCounts = resolved.filter(
      (item): item is { company: CompanySuggestion; count: number } =>
        item !== null
    );
    // Sort by most productions
    companyCounts.sort((a, b) => b.count - a.count);
    return companyCounts.map((item) => item.company);
  };

  const fetchCompanySuggestions = async (
    input: string,
    signal?: AbortSignal
  ) => {
    const trimmed = input.trim();
    if (trimmed.length < 2) {
      companyQueryRef.current = "";
      setCompanySuggestions([]);
      return;
    }
    try {
      const API_KEY = import.meta.env.VITE_TMDB_API_KEY;
      const response = await fetch(
        `https://api.themoviedb.org/3/search/company?api_key=${API_KEY}&query=${encodeURIComponent(
          trimmed
        )}`,
        { signal }
      );
      const data = await response.json();
      if (signal?.aborted) return;

      // Only show companies with at least one production
      const validCompanies = await getValidCompanySuggestions(
        data.results || [],
        signal
      );
      if (signal?.aborted) return;

      companyQueryRef.current = trimmed;
      setCompanySuggestions(validCompanies);
    } catch (error) {
      if (isAbortError(error, signal)) return;
      setCompanySuggestions([]);
    }
  };

  const handleSearchInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchTerm(value);

    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const trimmed = value.trim();
    if (trimmed.length < 2) {
      companyQueryRef.current = "";
      setSuggestions([]);
      setCompanySuggestions([]);
      setShowSuggestions(false);
      return;
    }

    if (searchTabRef.current === "titles") {
      companyQueryRef.current = "";
      setCompanySuggestions([]);
    }
    setShowSuggestions(true);

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      const controller = new AbortController();
      abortControllerRef.current = controller;
      fetchSuggestions(trimmed, controller.signal);
      if (searchTabRef.current === "companies") {
        fetchCompanySuggestions(trimmed, controller.signal);
      }
    }, 300);
  };

  const handleTabChange = (tab: "titles" | "companies") => {
    setSearchTab(tab);
    searchTabRef.current = tab;

    const trimmed = searchTerm.trim();
    if (
      tab === "companies" &&
      trimmed.length >= 2 &&
      (companySuggestions.length === 0 || companyQueryRef.current !== trimmed)
    ) {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        abortControllerRef.current?.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;
        fetchSuggestions(trimmed, controller.signal);
        fetchCompanySuggestions(trimmed, controller.signal);
        return;
      }

      if (
        !abortControllerRef.current ||
        abortControllerRef.current.signal.aborted
      ) {
        abortControllerRef.current = new AbortController();
      }
      fetchCompanySuggestions(trimmed, abortControllerRef.current.signal);
    }
  };

  const handleSuggestionClick = ({ media_type, id }: SearchResult) => {
    navigate(media_type === "person" ? `/person/${id}` : `/info/${media_type}/${id}`);
    closeSearch();
  };

  const handleCompanyClick = async (company: CompanySuggestion) => {
    if (typeof company.movie_count === "number" && company.movie_count > 0) {
      navigate(`/search?company=${company.id}`);
      closeSearch();
      return;
    }

    // Check if the company has at least one production
    try {
      const API_KEY = import.meta.env.VITE_TMDB_API_KEY;
      const url = `https://api.themoviedb.org/3/discover/movie?api_key=${API_KEY}&with_companies=${company.id}&language=en-US&page=1`;
      const response = await fetch(url);
      const data = await response.json();
      if (data.results && data.results.length > 0) {
        navigate(`/search?company=${company.id}`);
        closeSearch();
      } else {
        alert("No productions found for this company.");
      }
    } catch {
      alert("Failed to check company productions.");
    }
  };

  const spring = { type: "spring", stiffness: 420, damping: 34, mass: 0.8 } as const;

  const isReels = location.pathname === "/reels";

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 w-full px-0 py-3 lg:px-0 lg:py-3.5 ${
        isReels ? "hidden lg:block" : "block"
      }`}
    >
      {/* Seamless top scrim + feathered dark frosted glass when scrolled (no hard bottom line) */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-24 bg-gradient-to-b from-black/65 via-black/25 to-transparent"
      />
      <div
        aria-hidden
        className={`pointer-events-none fixed inset-x-0 top-0 -z-10 h-24 bg-[#0a0a0d]/80 backdrop-blur-md lg:backdrop-blur-xl transition-opacity duration-300 ${
          isScrolled ? "opacity-100" : "opacity-0"
        }`}
        style={{
          WebkitMaskImage: "linear-gradient(to bottom, black 68%, transparent 100%)",
          maskImage: "linear-gradient(to bottom, black 68%, transparent 100%)",
        }}
      />

      <div className="flex w-full items-center justify-between px-4 md:px-8 lg:px-14">
        {/* Left side */}
        <div className="flex items-center gap-3 sm:gap-8">
          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.94 }}
            transition={spring}
            onClick={() => navigate("/")}
            className="group flex items-center gap-2 rounded-full border-0 bg-transparent py-1 pl-0 pr-2"
          >
            <span className="liquid-glass liquid-refract-orb flex h-9 w-9 items-center justify-center rounded-full">
              <FilmIcon className="h-[17px] w-[17px] text-white transition-transform duration-500 ease-spring group-hover:rotate-[-12deg]" />
            </span>
            <span className="font-display text-lg sm:text-xl font-semibold tracking-tight text-white">
              Movie<span className="text-white/60">Zone</span>
            </span>
          </motion.button>

          {/* Desktop Navigation – sliding liquid pill (scroll-immune local coordinates) */}
          <nav
            ref={navRef}
            className="relative hidden lg:flex items-center gap-0.5 rounded-full p-1"
          >
            {navPill && (
              <motion.span
                aria-hidden="true"
                initial={false}
                animate={{ x: navPill.left, width: navPill.width }}
                transition={{ type: "spring", stiffness: 420, damping: 32 }}
                className="liquid-glass liquid-refract pointer-events-none absolute top-1 bottom-1 left-0 z-0 rounded-full !bg-white/[0.06]"
              />
            )}
            {navigation.map((item, idx) => {
              const active = idx === activeNavIndex;
              return (
                <button
                  key={item.name}
                  ref={(el) => {
                    navBtnRefs.current[idx] = el;
                  }}
                  onClick={() => navigate(item.href)}
                  className={`relative z-10 whitespace-nowrap rounded-full border-0 bg-transparent px-3.5 py-1.5 text-sm font-medium transition-colors duration-300 ${
                    active ? "text-white" : "text-white/60 hover:text-white"
                  }`}
                >
                  {item.name}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Right side */}
        <div className="flex items-center gap-2">
          {/* Desktop "More" dropdown (Coming Up, Donate, Discord, Telegram) */}
          <div className="relative hidden lg:block" ref={moreMenuRef}>
            <motion.button
              type="button"
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.94 }}
              transition={spring}
              onClick={() => setShowMoreMenu((v) => !v)}
              aria-expanded={showMoreMenu}
              aria-haspopup="menu"
              className={`liquid-glass liquid-refract flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium transition-colors ${
                showMoreMenu || isMoreActive
                  ? "text-white"
                  : "text-white/80 hover:text-white"
              }`}
            >
              <span>More</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${
                  showMoreMenu ? "rotate-180" : ""
                }`}
              />
            </motion.button>

            <AnimatePresence>
              {showMoreMenu && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
                  role="menu"
                  className="liquid-glass liquid-glass-strong absolute right-0 top-full mt-2.5 w-56 rounded-[24px] p-2 z-50 origin-top-right space-y-1"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => navigate("/reels")}
                    className={`w-full flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-sm font-medium transition-colors ${
                      location.pathname === "/reels"
                        ? "bg-white/15 text-white"
                        : "text-neutral-200 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <Clapperboard className="h-4 w-4 text-sky-300" />
                    <span>Clips &amp; Reels</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => navigate("/upcoming")}
                    className={`w-full flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-sm font-medium transition-colors ${
                      location.pathname === "/upcoming"
                        ? "bg-white/15 text-white"
                        : "text-neutral-200 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <CalendarDays className="h-4 w-4 text-fuchsia-300" />
                    <span>Coming Up</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => navigate("/donate")}
                    className={`w-full flex items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-sm font-medium transition-colors ${
                      location.pathname === "/donate"
                        ? "bg-white/15 text-white"
                        : "text-neutral-200 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <Heart className="h-4 w-4 text-rose-400" />
                    <span>Donate</span>
                  </button>

                  <div className="my-1.5 border-t border-white/10" />

                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <a
                      href="https://discord.gg/HdNtzXg22"
                      target="_blank"
                      rel="noopener noreferrer"
                      role="menuitem"
                      onClick={() => setShowMoreMenu(false)}
                      className="flex items-center justify-center gap-1.5 rounded-[14px] bg-white/[0.06] border border-white/10 px-2.5 py-2 text-xs font-medium text-neutral-200 hover:bg-[#5865F2]/25 hover:border-[#5865F2]/40 hover:text-white transition-colors"
                    >
                      <FaDiscord className="h-4 w-4 text-[#7289DA]" />
                      <span>Discord</span>
                    </a>
                    <a
                      href="https://t.me/MovieZoneOfficialChannel"
                      target="_blank"
                      rel="noopener noreferrer"
                      role="menuitem"
                      onClick={() => setShowMoreMenu(false)}
                      className="flex items-center justify-center gap-1.5 rounded-[14px] bg-white/[0.06] border border-white/10 px-2.5 py-2 text-xs font-medium text-neutral-200 hover:bg-[#26A5E4]/25 hover:border-[#26A5E4]/40 hover:text-white transition-colors"
                    >
                      <FaTelegramPlane className="h-3.5 w-3.5 text-[#29B6F6]" />
                      <span>Telegram</span>
                    </a>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Search Button (Compact orb on mobile, pill on sm+) */}
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.92 }}
            transition={spring}
            className="liquid-glass liquid-refract flex h-9 w-9 sm:w-auto lg:h-10 items-center justify-center gap-2 rounded-full sm:px-4 text-white/85 hover:text-white"
            onClick={() => setShowSearch(true)}
            aria-label="Search"
          >
            <SearchIcon className="h-[17px] w-[17px] lg:h-[18px] lg:w-[18px]" />
            <span className="hidden sm:inline text-sm font-medium">Search</span>
          </motion.button>
        </div>
      </div>

      {/* Floating Mobile Bottom Dock */}
      <MobileDock />

      {/* Search Modal */}
      <AnimatePresence>
        {showSearch && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={closeSearch}
            className="pointer-events-auto fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-20 sm:px-6 sm:pt-28 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: -18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: -12 }}
              transition={{ type: "spring", stiffness: 420, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass liquid-glass-strong relative w-full max-w-lg sm:max-w-2xl rounded-[32px] p-4 sm:p-5 will-change-transform"
            >
            <form onSubmit={handleSearch}>
              <div className="flex items-center gap-2 rounded-full bg-white/10 pl-4 pr-1.5 ring-1 ring-white/10 transition focus-within:bg-white/15 focus-within:ring-white/25">
                <SearchIcon className="h-5 w-5 text-white/60" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={handleSearchInput}
                  placeholder="Movies, shows, people…"
                  className="w-full bg-transparent px-1 py-3.5 text-[17px] text-white placeholder-white/40 focus:outline-none"
                  autoFocus
                />
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.9 }}
                  className="liquid-glass flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 hover:text-white"
                  onClick={closeSearch}
                >
                  <XIcon className="h-4 w-4" />
                </motion.button>
              </div>
            </form>

            {!searchTerm && <RecentSearches onSelect={closeSearch} />}

            {showSuggestions &&
              (companySuggestions.length > 0 || suggestions.length > 0) && (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={spring}
                  className="mt-4"
                >
                  <div className="relative mb-3 flex rounded-full bg-white/[0.06] p-1 ring-1 ring-white/10">
                    {(["titles", "companies"] as const).map((tab) => (
                      <button
                        key={tab}
                        className={`relative flex-1 rounded-full border-0 bg-transparent px-4 py-2 text-sm font-semibold transition-colors focus:outline-none ${
                          searchTab === tab ? "text-white" : "text-white/50 hover:text-white/80"
                        }`}
                        onClick={() => handleTabChange(tab)}
                      >
                        {searchTab === tab && (
                          <motion.span
                            layoutId="search-tab-pill"
                            transition={{ type: "spring", stiffness: 420, damping: 32 }}
                            className="liquid-glass absolute inset-0 rounded-full !bg-white/15"
                          />
                        )}
                        <span className="relative z-10">
                          {tab === "titles" ? "Titles & People" : "Production Companies"}
                        </span>
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 gap-2 p-2 max-h-[60vh] overflow-y-auto">
                    {searchTab === "titles" && suggestions.length > 0 && (
                      <div>
                        <div className="flex flex-col gap-1">
                          {suggestions.map((suggestion) => (
                            <div
                              key={`${suggestion.media_type}-${suggestion.id}`}
                              className="flex items-center gap-3 p-2 hover:bg-white/5 cursor-pointer rounded-xl transition-colors"
                              onClick={() => handleSuggestionClick(suggestion)}
                            >
                              <div className="relative h-12 w-20">
                                <div className="animate-pulse absolute inset-0 bg-white/10 rounded-xl" />
                                <img
                                  src={tmdbImage(
                                    suggestion.backdrop_path ||
                                      suggestion.poster_path ||
                                      suggestion.profile_path,
                                    "w300"
                                  )}
                                  loading="lazy"
                                  decoding="async"
                                  alt={suggestion.title || suggestion.name}
                                  className="h-12 w-20 object-cover object-[50%_25%] rounded-xl absolute inset-0 transition-opacity duration-300"
                                  onLoad={(e) => {
                                    const target = e.target as HTMLImageElement;
                                    target.style.opacity = "1";
                                  }}
                                  style={{ opacity: "0" }}
                                />
                              </div>
                              <div>
                                <p className="text-white font-medium text-base md:text-lg">
                                  {suggestion.title || suggestion.name}
                                </p>
                                <div className="flex items-center gap-2 text-xs md:text-sm text-neutral-400">
                                  <span>
                                    {{ movie: "Movie", tv: "TV Show", person: "Person" }[
                                      suggestion.media_type
                                    ] ?? ""}
                                  </span>
                                  {(suggestion.release_date ||
                                    suggestion.first_air_date) && (
                                    <>
                                      <span>•</span>
                                      <span>
                                        {suggestion.release_date?.split(
                                          "-"
                                        )[0] ||
                                          suggestion.first_air_date?.split(
                                            "-"
                                          )[0]}
                                      </span>
                                    </>
                                  )}
                                  {suggestion.vote_average > 0 && (
                                    <>
                                      <span>•</span>
                                      <span className="text-emerald-400 font-medium">
                                        {Math.round(
                                          suggestion.vote_average * 10
                                        )}
                                        % Match
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {searchTab === "companies" &&
                      companySuggestions.length > 0 && (
                        <div>
                          <div className="flex flex-col gap-1">
                            {companySuggestions.map((company) => (
                              <div
                                key={company.id}
                                className="flex items-center gap-3 p-2 hover:bg-white/5 cursor-pointer rounded-xl transition-colors"
                                onClick={() => handleCompanyClick(company)}
                              >
                                <div>
                                  <p className="text-white font-medium text-base md:text-lg">
                                    {company.name}
                                  </p>
                                  <div className="text-gray-400 text-xs md:text-sm">
                                    Productions: {company.movie_count || "?"}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </div>
                </motion.div>
              )}
          </motion.div>
        </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

export default Header;