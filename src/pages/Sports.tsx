import React, { useEffect, useState, useMemo, useCallback } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Radio,
  Tv,
  CalendarDays,
  Play,
  Search,
  RefreshCw,
  Clock,
  Link2,
  AlertCircle,
  Sparkles,
  X,
  ChevronDown,
  Share2,
} from "lucide-react";
import { FiFilter, FiRefreshCw } from "react-icons/fi";
import toast from "react-hot-toast";
import {
  SportsChannel,
  SportsEvent,
  FEATURED_SPORTS,
  CHANNEL_CATEGORIES,
  ChannelCategory,
  fetchSportsChannels,
  fetchTodaysSportsEvents,
  isLiveMatchStatus,
  clearSportsCache,
} from "../utils/sportsApi";
import { useVideoModal } from "../context/VideoModalContext";
import { LiquidSegmentedControl } from "../components/common/LiquidGlassControls";
import { isLowRamOrReducedMotion } from "../utils/downloadCache";
import { preconnectOrigin } from "../utils/streamPreconnect";
import { shareLink } from "../utils/share";

type SportsTab = "channels" | "matches";
type ChannelFilter = "All" | "HD" | ChannelCategory;

const MATCH_FILTERS = ["All", ...FEATURED_SPORTS] as const;
const CHANNELS_PAGE_SIZE = 24;

function TeamLogo({ name, src }: { name: string; src?: string | null }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-white/[0.06] text-xs font-bold text-neutral-200">
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain p-1"
          onError={() => setFailed(true)}
        />
      ) : (
        name.slice(0, 1).toUpperCase() || "?"
      )}
    </span>
  );
}

const EventMatchup = React.memo(({ event }: { event: SportsEvent }) => {
  const hasScore = event.intHomeScore != null && event.intAwayScore != null;

  if (!event.strHomeTeam && !event.strAwayTeam) {
    return (
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h3 className="min-w-0 text-sm sm:text-base font-semibold leading-snug text-white">
          {event.strEvent}
        </h3>
        {hasScore && (
          <span className="shrink-0 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-xs sm:text-sm font-bold text-white">
            {event.intHomeScore} - {event.intAwayScore}
          </span>
        )}
      </div>
    );
  }

  const home = event.strHomeTeam || event.strEvent;
  const away = event.strAwayTeam || "TBD";

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <TeamLogo name={home} src={event.strHomeTeamBadge} />
        <span className="truncate text-xs sm:text-sm font-semibold text-white">
          {home}
        </span>
      </div>
      <span className="rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-xs sm:text-sm font-bold tabular-nums text-white">
        {hasScore ? `${event.intHomeScore} - ${event.intAwayScore}` : "VS"}
      </span>
      <div className="flex min-w-0 items-center justify-end gap-2">
        <span className="truncate text-right text-xs sm:text-sm font-semibold text-white">
          {away}
        </span>
        <TeamLogo name={away} src={event.strAwayTeamBadge} />
      </div>
    </div>
  );
});

const ChannelCard = React.memo(
  ({
    channel,
    onWatch,
  }: {
    channel: SportsChannel;
    onWatch: (ch: SportsChannel) => void;
  }) => {
    const [logoFailed, setLogoFailed] = useState(false);

    return (
      <div
        className="glass-chip group flex items-center justify-between gap-3.5 p-4 rounded-[22px] hover:border-white/25 hover:-translate-y-0.5 transition-all duration-200"
        style={{ contain: "layout style" }}
      >
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-12 h-12 rounded-[14px] bg-white/[0.06] border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
            {channel.logo && !logoFailed ? (
              <img
                src={channel.logo}
                alt=""
                loading="lazy"
                decoding="async"
                className="w-full h-full object-contain p-1.5"
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <Tv className="w-5 h-5 text-neutral-400" />
            )}
          </div>

          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">
              {channel.name}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-neutral-400">
              <span className="inline-flex items-center gap-1 text-emerald-300 font-medium">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Live
              </span>
              {channel.quality && (
                <span className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/15 text-[10px] font-semibold text-neutral-200">
                  {channel.quality}
                </span>
              )}
              {channel.category && channel.category !== "General" && (
                <span className="text-[10px] text-neutral-400 truncate">
                  · {channel.category}
                </span>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onWatch(channel)}
          onMouseEnter={() => preconnectOrigin(channel.url)}
          className="btn-primary px-3.5 py-2 text-xs shrink-0"
        >
          <Play className="w-3 h-3 fill-neutral-950" />
          <span>Watch</span>
        </button>
      </div>
    );
  }
);

function Sports() {
  const { openModal } = useVideoModal();
  const reduceMotion = isLowRamOrReducedMotion();

  const [activeTab, setActiveTab] = useState<SportsTab>("channels");
  const [channels, setChannels] = useState<SportsChannel[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(true);
  const [channelsError, setChannelsError] = useState(false);
  const [channelCategory, setChannelCategory] = useState<ChannelFilter>("All");
  const [visibleChannelCount, setVisibleChannelCount] = useState(CHANNELS_PAGE_SIZE);

  const [events, setEvents] = useState<SportsEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [selectedSport, setSelectedSport] = useState<string>("All");
  const [liveOnly, setLiveOnly] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [customStreamUrl, setCustomStreamUrl] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    document.title = "Sports Live - MovieZone";
  }, []);

  // Scroll listener for floating mobile filter orb (matches FilterLayout)
  useEffect(() => {
    let rafId: number | null = null;
    let lastScrolled = window.scrollY > 50;
    if (lastScrolled) setIsScrolled(true);

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const nextScrolled = window.scrollY > 50;
        if (nextScrolled !== lastScrolled) {
          lastScrolled = nextScrolled;
          setIsScrolled(nextScrolled);
        }
      });
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    document.body.style.overflow = isMobileFilterOpen ? "hidden" : "unset";
    return () => {
      document.body.style.overflow = "unset";
    };
  }, [isMobileFilterOpen]);

  useEffect(() => {
    const controller = new AbortController();
    setChannelsLoading(true);
    setChannelsError(false);

    fetchSportsChannels(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setChannels(list);
          setChannelsLoading(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        console.error("Failed to fetch sports channels:", err);
        setChannelsError(true);
        setChannelsLoading(false);
      });

    return () => controller.abort();
  }, [refreshNonce]);

  useEffect(() => {
    const controller = new AbortController();
    setEventsLoading(true);

    fetchTodaysSportsEvents(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setEvents(list);
          setEventsLoading(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        console.error("Failed to fetch sports events:", err);
        setEventsLoading(false);
      });

    return () => controller.abort();
  }, [refreshNonce]);

  useEffect(() => {
    setVisibleChannelCount(CHANNELS_PAGE_SIZE);
  }, [channelCategory, searchQuery]);

  const channelCategoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: channels.length, HD: 0 };
    for (const ch of channels) {
      if (ch.quality) counts.HD = (counts.HD || 0) + 1;
      if (ch.category) counts[ch.category] = (counts[ch.category] || 0) + 1;
    }
    return counts;
  }, [channels]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (channelCategory === "HD" && !c.quality) return false;
      if (
        channelCategory !== "All" &&
        channelCategory !== "HD" &&
        c.category !== channelCategory
      ) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.group && c.group.toLowerCase().includes(q)) ||
        (c.category && c.category.toLowerCase().includes(q))
      );
    });
  }, [channels, channelCategory, searchQuery]);

  const visibleChannels = useMemo(
    () => filteredChannels.slice(0, visibleChannelCount),
    [filteredChannels, visibleChannelCount]
  );

  const sportEventCounts = useMemo(() => {
    const counts: Record<string, number> = { All: events.length };
    for (const ev of events) {
      counts[ev.strSport] = (counts[ev.strSport] || 0) + 1;
    }
    return counts;
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (liveOnly && !isLiveMatchStatus(ev.strStatus)) return false;
      if (selectedSport !== "All" && ev.strSport !== selectedSport) {
        return false;
      }
      if (!q) return true;
      return (
        ev.strEvent.toLowerCase().includes(q) ||
        ev.strLeague.toLowerCase().includes(q) ||
        (ev.strHomeTeam?.toLowerCase().includes(q) ?? false) ||
        (ev.strAwayTeam?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [events, selectedSport, liveOnly, searchQuery]);

  const liveMatchCount = useMemo(
    () => events.filter((e) => isLiveMatchStatus(e.strStatus)).length,
    [events]
  );
  const liveEvents = useMemo(
    () => events.filter((event) => isLiveMatchStatus(event.strStatus)).slice(0, 4),
    [events]
  );

  const activeFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (activeTab === "channels"
      ? channelCategory !== "All"
        ? 1
        : 0
      : (selectedSport !== "All" ? 1 : 0) + (liveOnly ? 1 : 0));

  const resetFilters = () => {
    setSearchQuery("");
    setChannelCategory("All");
    setSelectedSport("All");
    setLiveOnly(false);
  };

  const handleRefresh = useCallback(() => {
    clearSportsCache();
    setRefreshNonce((n) => n + 1);
    toast.success("Refreshing live sports feeds");
  }, []);

  const handleWatchChannel = useCallback(
    (channel: SportsChannel) => {
      const backupChannels = filteredChannels.slice(0, 6).map((ch, idx) => ({
        key: `ch-${idx}`,
        name: ch.name.length > 18 ? `${ch.name.slice(0, 16)}…` : ch.name,
        url: ch.url,
      }));

      const hasCurrent = backupChannels.some((b) => b.url === channel.url);
      const sources = hasCurrent
        ? backupChannels
        : [
            {
              key: "ch-current",
              name:
                channel.name.length > 18
                  ? `${channel.name.slice(0, 16)}…`
                  : channel.name,
              url: channel.url,
            },
            ...backupChannels.slice(0, 5),
          ];

      const activeKey =
        sources.find((s) => s.url === channel.url)?.key || sources[0]?.key;

      openModal(channel.url, {
        title: channel.name,
        kind: "live",
        sources,
        activeSourceKey: activeKey,
      });
    },
    [filteredChannels, openModal]
  );

  const handleCustomStreamSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = customStreamUrl.trim();
      if (!trimmed) {
        toast.error("Paste an .m3u8 live stream URL first");
        return;
      }
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          toast.error("Enter a valid http/https stream URL");
          return;
        }
        setIsMobileFilterOpen(false);
        openModal(trimmed, {
          title: parsed.hostname || "Custom Live Stream",
          kind: "live",
        });
      } catch {
        toast.error("Please enter a valid stream URL");
      }
    },
    [customStreamUrl, openModal]
  );

  const handleWatchHighlight = useCallback(
    (ev: SportsEvent) => {
      if (!ev.strVideo) return;
      openModal(ev.strVideo, {
        title: `${ev.strEvent} · Highlights`,
        kind: "trailer",
      });
    },
    [openModal]
  );

  const isRefreshing = channelsLoading || eventsLoading;

  const renderSidebarContent = (isMobile = false) => (
    <div
      className={`w-full flex flex-col bg-transparent ${
        isMobile ? "h-dvh" : "h-full"
      }`}
    >
      {/* Sidebar Header (matches Filter.tsx) */}
      <div className="z-20 shrink-0 p-4 border-b border-white/10 bg-ink-900/95 flex items-center justify-between">
        <h3 className="text-base font-semibold text-white flex items-center gap-2.5">
          <FiFilter className="w-4 h-4 text-neutral-300" />
          <span>Filters</span>
        </h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetFilters}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-neutral-300 hover:text-white hover:bg-white/10 transition-colors group"
          >
            <FiRefreshCw className="w-3.5 h-3.5 group-hover:rotate-180 transition-transform duration-500" />
            <span className="text-xs font-medium">Reset</span>
          </button>
          {isMobile && (
            <button
              type="button"
              onClick={() => setIsMobileFilterOpen(false)}
              aria-label="Close filters"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.06] text-neutral-300 hover:bg-white/15 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Filter Sections */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain">
        {/* Search Section */}
        <div className="p-4 border-b border-white/10 space-y-2.5">
          <label className="text-xs font-medium text-neutral-300 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-neutral-400" />
            <span>Search</span>
          </label>
          <div className="relative">
            <input
              type="text"
              placeholder={
                activeTab === "channels"
                  ? "Filter channels..."
                  : "Teams or leagues..."
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full rounded-[14px] border border-white/10 bg-white/[0.05] pl-3.5 pr-8 py-2 text-xs sm:text-[13px] text-white placeholder-neutral-500 outline-none focus:border-white/30 focus:bg-white/[0.08]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Categories / Sport Chips */}
        {activeTab === "channels" ? (
          <div className="p-4 border-b border-white/10 space-y-3">
            <div className="text-xs font-medium text-neutral-300 flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-neutral-400" />
              <span>Channel Categories</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {CHANNEL_CATEGORIES.filter(
                (cat) => cat === "All" || (channelCategoryCounts[cat] || 0) > 0
              ).map((cat) => {
                const active = channelCategory === cat;
                const count = channelCategoryCounts[cat] || 0;
                return (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setChannelCategory(cat)}
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-2 text-xs rounded-[14px] border transition-colors ${
                      active
                        ? "bg-white/[0.14] text-white border-white/20 font-semibold"
                        : "bg-white/[0.04] text-neutral-300 border-white/10 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <span className="truncate">{cat === "HD" ? "HD / 4K" : cat}</span>
                    <span className="text-[10px] text-neutral-400">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="p-4 border-b border-white/10 space-y-3">
            <div className="text-xs font-medium text-neutral-300 flex items-center gap-2">
              <CalendarDays className="w-3.5 h-3.5 text-neutral-400" />
              <span>Sports & Status</span>
            </div>

            {liveMatchCount > 0 && (
              <button
                type="button"
                aria-pressed={liveOnly}
                onClick={() => setLiveOnly((v) => !v)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-[14px] text-xs font-medium border transition-colors ${
                  liveOnly
                    ? "bg-rose-500/20 border-rose-400/40 text-rose-200"
                    : "bg-white/[0.04] border-white/10 text-neutral-300 hover:bg-white/10"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      liveOnly ? "bg-rose-400 animate-pulse" : "bg-neutral-400"
                    }`}
                  />
                  <span>Live Only</span>
                </span>
                <span>{liveMatchCount}</span>
              </button>
            )}

            <div className="grid grid-cols-1 gap-1.5">
              {MATCH_FILTERS.map((sport) => {
                const active = selectedSport === sport;
                const count = sportEventCounts[sport] || 0;
                return (
                  <button
                    key={sport}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedSport(sport)}
                    className={`flex items-center justify-between px-3 py-2 text-xs rounded-[14px] border transition-colors ${
                      active
                        ? "bg-white/[0.14] text-white border-white/20 font-semibold"
                        : "bg-white/[0.04] text-neutral-300 border-white/10 hover:bg-white/10 hover:text-white"
                    }`}
                  >
                    <span className="truncate">{sport}</span>
                    <span className="text-[10px] text-neutral-400">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Custom HLS (.m3u8) Stream Launcher */}
        <form onSubmit={handleCustomStreamSubmit} className="p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs font-medium text-neutral-300">
            <span className="inline-flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-neutral-400" />
              <span>Custom HLS (.m3u8)</span>
            </span>
            <span className="text-[10px] text-neutral-500">PiP Ready</span>
          </div>
          <input
            type="url"
            placeholder="https://.../stream.m3u8"
            value={customStreamUrl}
            onChange={(e) => setCustomStreamUrl(e.target.value)}
            className="w-full rounded-[14px] border border-white/10 bg-white/[0.05] px-3 py-2 text-xs text-white placeholder-neutral-500 outline-none focus:border-white/30 focus:bg-white/[0.08]"
          />
          <button
            type="submit"
            className="btn-primary w-full py-2 text-xs"
          >
            <Play className="w-3 h-3 fill-neutral-950" />
            <span>Play Stream</span>
          </button>
        </form>
      </div>

      {isMobile && (
        <div className="shrink-0 p-4 border-t border-white/10 bg-ink-900/95">
          <button
            type="button"
            onClick={() => setIsMobileFilterOpen(false)}
            className="btn-primary w-full py-3 px-4 text-sm"
          >
            Show results
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="mt-[68px] min-h-screen">
      <div className="relative min-h-[calc(100vh-68px)] pt-4">
        {/* Desktop Sidebar (matches FilterLayout) */}
        <aside className="hidden md:block fixed left-3 w-[276px] lg:w-[296px] xl:w-[312px] top-[84px] bottom-4 glass-panel rounded-[28px] overflow-hidden">
          {renderSidebarContent(false)}
        </aside>

        {/* Mobile Floating Filter Button (matches FilterLayout) */}
        <div
          className={`md:hidden fixed top-20 right-4 z-40 transition-transform duration-300 ${
            isScrolled ? "translate-y-0" : "translate-y-[115%]"
          }`}
        >
          <button
            type="button"
            onClick={() => setIsMobileFilterOpen(true)}
            aria-label="Open sports filters"
            className="liquid-glass liquid-glass-strong liquid-refract-orb relative flex items-center justify-center w-11 h-11 rounded-full text-white border-fuchsia-300/30 shadow-[0_8px_24px_-6px_rgba(217,70,239,0.5)] transition-transform duration-300 ease-spring hover:scale-110 active:scale-90"
          >
            <FiFilter className="w-5 h-5" />
            {activeFilterCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-white px-1 text-[11px] font-semibold text-neutral-950">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Mobile Filter Drawer */}
        {isMobileFilterOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-sm"
              onClick={() => setIsMobileFilterOpen(false)}
            />
            <div className="liquid-glass liquid-glass-strong fixed right-0 top-0 bottom-0 w-full max-w-[90%] sm:max-w-[400px] overflow-hidden rounded-l-[28px]">
              {renderSidebarContent(true)}
            </div>
          </div>
        )}

        {/* Main Content (matches Browse / Anime) */}
        <main className="md:pl-[292px] lg:pl-[312px] xl:pl-[328px]">
          <div className="p-2 md:p-4">
            <div className="space-y-6 pb-8">
              {/* Header Row */}
              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                <div className="pr-14 md:pr-0">
                  <div className="flex items-center gap-2.5">
                    <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                      Sports Live
                    </h1>
                    {liveMatchCount > 0 && (
                      <span className="glass-chip inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-rose-200 border-rose-400/25">
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                        {liveMatchCount} Live
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-neutral-400 mt-1">
                    {channelsLoading
                      ? "Loading live sports channels and match scoreboards..."
                      : `${channels.length} live channels · ${events.length} today's fixtures and real-time scores.`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={isRefreshing}
                    className="btn-glass h-10 px-4 text-xs sm:text-sm disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
                    />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      shareLink("Sports Live - MovieZone", "/sports")
                    }
                    className="btn-glass h-10 px-4 text-xs sm:text-sm"
                  >
                    <Share2 className="h-4 w-4" />
                    <span>Share</span>
                  </button>
                </div>
              </div>

              {/* Discovery / Mode Tabs */}
              <div className="overflow-x-auto scrollbar-none -mx-1 px-1">
                <LiquidSegmentedControl<SportsTab>
                  layoutId="sports-main-tab-lens"
                  value={activeTab}
                  onChange={setActiveTab}
                  className="w-max"
                  options={[
                    {
                      value: "channels",
                      label: "Live Channels",
                      count: channels.length,
                      icon: <Radio className="w-3.5 h-3.5" />,
                    },
                    {
                      value: "matches",
                      label: "Matches & Scores",
                      count: events.length,
                      icon: <CalendarDays className="w-3.5 h-3.5" />,
                    },
                  ]}
                />
              </div>

              {/* Tab Content */}
              <AnimatePresence mode="wait" initial={false}>
                {activeTab === "channels" ? (
                  <motion.div
                    key="sports-channels-tab"
                    initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
                    className="space-y-6"
                  >
                    {!channelsLoading && liveEvents.length > 0 && (
                      <section className="space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="relative flex h-2.5 w-2.5">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-60" />
                              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
                            </span>
                            <h2 className="font-display text-base sm:text-lg font-bold text-white">
                              Live right now
                            </h2>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveTab("matches")}
                            className="text-xs font-medium text-neutral-300 hover:text-white transition-colors"
                          >
                            All matches <span aria-hidden="true">→</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                          {liveEvents.map((event) => (
                            <article
                              key={event.idEvent}
                              className="glass-chip rounded-[20px] p-4 space-y-3 border-rose-400/15"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="min-w-0 truncate text-[11px] font-medium text-neutral-400">
                                  {event.strSport}{" "}
                                  <span className="text-neutral-600">/</span>{" "}
                                  {event.strLeague}
                                </span>
                                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-rose-400/25 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-200">
                                  <span className="h-1.5 w-1.5 rounded-full bg-rose-400 animate-pulse" />
                                  {event.strStatus?.replace(/^LIVE\s*·\s*/i, "") ||
                                    "Live"}
                                </span>
                              </div>
                              <EventMatchup event={event} />
                            </article>
                          ))}
                        </div>
                      </section>
                    )}

                    {channelsLoading ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
                        {Array.from({ length: 9 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="glass-chip rounded-[22px] p-4 flex items-center gap-4"
                          >
                            <div className="w-12 h-12 rounded-2xl skeleton-shimmer shrink-0" />
                            <div className="flex-1 space-y-2">
                              <div className="h-4 w-3/4 rounded skeleton-shimmer" />
                              <div className="h-3 w-1/2 rounded skeleton-shimmer" />
                            </div>
                            <div className="h-9 w-20 rounded-full skeleton-shimmer shrink-0" />
                          </div>
                        ))}
                      </div>
                    ) : channelsError ? (
                      <div className="glass-chip rounded-[24px] p-8 text-center flex flex-col items-center gap-3">
                        <AlertCircle className="w-8 h-8 text-amber-400" />
                        <p className="text-sm font-semibold text-white">
                          Couldn&apos;t load public sports channels
                        </p>
                        <p className="text-xs text-neutral-400 max-w-sm">
                          The public channel directory may be temporarily
                          unreachable. Retry or paste an `.m3u8` URL in the
                          sidebar.
                        </p>
                        <button
                          type="button"
                          onClick={handleRefresh}
                          className="btn-glass px-4 py-2 text-xs mt-1"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Retry
                        </button>
                      </div>
                    ) : filteredChannels.length === 0 ? (
                      <div className="glass-chip rounded-[24px] p-8 text-center space-y-3">
                        <p className="text-sm font-medium text-neutral-200">
                          No matching sports channels found
                        </p>
                        <p className="text-xs text-neutral-400">
                          Try resetting your filters in the sidebar.
                        </p>
                        <button
                          type="button"
                          onClick={resetFilters}
                          className="btn-glass px-4 py-2 text-xs"
                        >
                          Reset Filters
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
                          {visibleChannels.map((channel) => (
                            <ChannelCard
                              key={channel.id}
                              channel={channel}
                              onWatch={handleWatchChannel}
                            />
                          ))}
                        </div>

                        {filteredChannels.length > visibleChannelCount && (
                          <div className="flex justify-center pt-2">
                            <button
                              type="button"
                              onClick={() =>
                                setVisibleChannelCount(
                                  (c) => c + CHANNELS_PAGE_SIZE
                                )
                              }
                              className="btn-glass px-6 py-2.5 text-xs sm:text-sm"
                            >
                              <ChevronDown className="w-4 h-4" />
                              <span>
                                Show more channels (
                                {filteredChannels.length - visibleChannelCount}{" "}
                                remaining)
                              </span>
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </motion.div>
                ) : (
                  <motion.div
                    key="sports-matches-tab"
                    initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
                    className="space-y-4"
                  >
                    {eventsLoading ? (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        {Array.from({ length: 6 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="glass-chip rounded-[22px] p-5 space-y-3"
                          >
                            <div className="h-3.5 w-1/3 rounded skeleton-shimmer" />
                            <div className="h-5 w-3/4 rounded skeleton-shimmer" />
                            <div className="h-4 w-1/2 rounded skeleton-shimmer" />
                          </div>
                        ))}
                      </div>
                    ) : filteredEvents.length === 0 ? (
                      <div className="glass-chip rounded-[24px] p-8 text-center space-y-3">
                        <p className="text-sm font-medium text-neutral-200">
                          No matches listed for this filter today
                        </p>
                        <p className="text-xs text-neutral-400">
                          Try selecting &ldquo;All&rdquo; sports or switch to
                          Live Channels.
                        </p>
                        {activeFilterCount > 0 && (
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="btn-glass px-4 py-2 text-xs"
                          >
                            Reset Filters
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
                        {filteredEvents.map((ev) => {
                          const live = isLiveMatchStatus(ev.strStatus);

                          return (
                            <div
                              key={ev.idEvent}
                              className={`glass-chip rounded-[22px] p-5 flex flex-col justify-between gap-4 hover:border-white/25 transition-colors ${
                                live ? "border-rose-400/20" : ""
                              }`}
                              style={{ contain: "layout style" }}
                            >
                              <div className="space-y-2.5">
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="inline-flex items-center gap-1.5 text-neutral-400 font-medium truncate">
                                    <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                                    <span className="truncate">
                                      {ev.strSport} · {ev.strLeague}
                                    </span>
                                  </span>

                                  {live ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-400/35 text-rose-200 font-semibold shrink-0">
                                      <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                                      {ev.strStatus || "LIVE"}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-neutral-400 shrink-0">
                                      <Clock className="w-3 h-3" />
                                      {ev.strStatus ||
                                        ev.strTime?.slice(0, 5) ||
                                        ev.dateEvent}
                                    </span>
                                  )}
                                </div>

                                <EventMatchup event={ev} />

                                {ev.strVenue && (
                                  <p className="text-xs text-neutral-400 truncate">
                                    {ev.strVenue}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10">
                                <span className="text-[11px] text-neutral-400">
                                  {ev.dateEvent}
                                </span>
                                {ev.strVideo ? (
                                  <button
                                    type="button"
                                    onClick={() => handleWatchHighlight(ev)}
                                    className="btn-glass px-3.5 py-1.5 text-xs"
                                  >
                                    <Play className="w-3 h-3" />
                                    <span>Highlights</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab("channels")}
                                    className="text-xs text-neutral-300 hover:text-white transition-colors"
                                  >
                                    Browse Live TV →
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export default Sports;
