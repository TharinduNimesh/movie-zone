export type ChannelCategory =
  | "Football"
  | "Cricket"
  | "Basketball"
  | "Motorsport"
  | "Combat"
  | "General";

export interface SportsChannel {
  id: string;
  name: string;
  logo?: string;
  group?: string;
  url: string;
  quality?: string;
  category: ChannelCategory;
}

export interface SportsEvent {
  idEvent: string;
  strEvent: string;
  strSport: string;
  strLeague: string;
  strHomeTeam?: string;
  strAwayTeam?: string;
  intHomeScore?: string | null;
  intAwayScore?: string | null;
  strStatus?: string | null;
  dateEvent: string;
  strTime?: string | null;
  strTimestamp?: string | null;
  strThumb?: string | null;
  strHomeTeamBadge?: string | null;
  strAwayTeamBadge?: string | null;
  strVenue?: string | null;
  strVideo?: string | null;
}

const CHANNELS_CACHE_KEY = "mz:sports:channels:v2";
const EVENTS_CACHE_KEY = "mz:sports:events:v3";
const CHANNELS_TTL_MS = 15 * 60 * 1000;
const EVENTS_TTL_MS = 5 * 60 * 1000;

const SPORTS_PLAYLIST_URL =
  "https://iptv-org.github.io/iptv/categories/sports.m3u";

export const FEATURED_SPORTS = [
  "Soccer",
  "Basketball",
  "American Football",
  "Motorsport",
  "Fighting",
] as const;

export const CHANNEL_CATEGORIES: ReadonlyArray<"All" | "HD" | ChannelCategory> = [
  "All",
  "HD",
  "Football",
  "Cricket",
  "Basketball",
  "Motorsport",
  "Combat",
];

function inferChannelCategory(name: string, group?: string): ChannelCategory {
  const text = `${name} ${group || ""}`.toLowerCase();
  if (/cricket|ipl|willow|ptv sports|ten sports|star sports/.test(text)) return "Cricket";
  if (/football|soccer|premier|liga|calcio|bundesliga|uefa|fifa|gol|bein/.test(text)) return "Football";
  if (/nba|basket|hoops/.test(text)) return "Basketball";
  if (/f1|formula|moto|motor|racing|nascar|speed/.test(text)) return "Motorsport";
  if (/ufc|mma|box|fight|wwe|wrestling|combat|glory/.test(text)) return "Combat";
  return "General";
}

export function clearSportsCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(CHANNELS_CACHE_KEY);
    const today = getTodayDateString();
    window.sessionStorage.removeItem(`${EVENTS_CACHE_KEY}:${today}`);
  } catch {
    // Ignore storage errors
  }
}

function readSessionCache<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value: T; expiresAt: number };
    if (parsed && parsed.expiresAt > Date.now()) {
      return parsed.value;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeSessionCache<T>(key: string, value: T, ttlMs: number): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      key,
      JSON.stringify({ value, expiresAt: Date.now() + ttlMs })
    );
  } catch {
    // Ignore quota/storage errors
  }
}

function parseM3uPlaylist(m3uText: string): SportsChannel[] {
  const lines = m3uText.split(/\r?\n/);
  const channels: SportsChannel[] = [];
  const seenUrls = new Set<string>();

  let pendingMeta: {
    name: string;
    logo?: string;
    group?: string;
    quality?: string;
  } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(",");
      const rawName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "";
      const qualityMatch = rawName.match(/\b(1080p|720p|480p|4K|HD)\b/i);
      const cleanName = rawName
        .replace(/\[[^\]]*\]/g, "")
        .replace(/\((?:Geo-blocked|Not 24\/7)\)/gi, "")
        .trim();

      pendingMeta = {
        name: cleanName || "Sports Channel",
        logo: logoMatch?.[1]?.startsWith("https://") ? logoMatch[1] : undefined,
        group: groupMatch?.[1] || "Sports",
        quality: qualityMatch?.[1]?.toUpperCase(),
      };
      continue;
    }

    if (line.startsWith("#")) continue;

    if (
      pendingMeta &&
      line.startsWith("https://") &&
      /\.m3u8(\?.*)?$/i.test(line) &&
      !seenUrls.has(line)
    ) {
      seenUrls.add(line);
      channels.push({
        id: `${channels.length}-${pendingMeta.name}`,
        name: pendingMeta.name,
        logo: pendingMeta.logo,
        group: pendingMeta.group,
        quality: pendingMeta.quality,
        category: inferChannelCategory(pendingMeta.name, pendingMeta.group),
        url: line,
      });
    }
    pendingMeta = null;
  }

  // Prioritize channels with logos & HD labels first, cap at 120 for snappy rendering
  channels.sort((a, b) => {
    const scoreA = (a.logo ? 2 : 0) + (a.quality ? 1 : 0);
    const scoreB = (b.logo ? 2 : 0) + (b.quality ? 1 : 0);
    return scoreB - scoreA;
  });

  return channels.slice(0, 120);
}

export async function fetchSportsChannels(
  signal?: AbortSignal
): Promise<SportsChannel[]> {
  const cached = readSessionCache<SportsChannel[]>(CHANNELS_CACHE_KEY);
  if (cached) return cached;

  const res = await fetch(SPORTS_PLAYLIST_URL, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const parsed = parseM3uPlaylist(text);
  writeSessionCache(CHANNELS_CACHE_KEY, parsed, CHANNELS_TTL_MS);
  return parsed;
}

function getTodayDateString(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function isLiveMatchStatus(status?: string | null): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  if (!s || s === "not started" || s === "ns" || s === "match finished" || s === "ft" || s === "aet" || s === "pen" || s === "postponed" || s === "cancelled") {
    return false;
  }
  return (
    s.includes("live") ||
    s.includes("half") ||
    s.includes("ht") ||
    s.includes("in play") ||
    s.includes("quarter") ||
    s.includes("inning") ||
    s.includes("'") ||
    /^\d+h|\d+q/i.test(s)
  );
}

const ESPN_SCOREBOARD_ENDPOINTS: Array<{ sport: string; league: string; url: string }> = [
  {
    sport: "Soccer",
    league: "Premier League",
    url: "https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard",
  },
  {
    sport: "Soccer",
    league: "Champions League",
    url: "https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard",
  },
  {
    sport: "Soccer",
    league: "La Liga",
    url: "https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard",
  },
  {
    sport: "Soccer",
    league: "Serie A",
    url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard",
  },
  {
    sport: "Soccer",
    league: "Bundesliga",
    url: "https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard",
  },
  {
    sport: "Basketball",
    league: "NBA",
    url: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
  },
  {
    sport: "American Football",
    league: "NFL",
    url: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard",
  },
  {
    sport: "Motorsport",
    league: "Formula 1",
    url: "https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard",
  },
  {
    sport: "Fighting",
    league: "UFC",
    url: "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard",
  },
];

interface EspnCompetitor {
  homeAway?: string;
  score?: string;
  team?: { displayName?: string; shortDisplayName?: string; logo?: string };
}

interface EspnEvent {
  id?: string;
  name?: string;
  date?: string;
  status?: {
    type?: {
      state?: string; // "pre" | "in" | "post"
      shortDetail?: string;
      description?: string;
    };
  };
  competitions?: Array<{
    venue?: { fullName?: string };
    competitors?: EspnCompetitor[];
  }>;
}

export async function fetchTodaysSportsEvents(
  signal?: AbortSignal
): Promise<SportsEvent[]> {
  const today = getTodayDateString();
  const cacheKey = `${EVENTS_CACHE_KEY}:${today}`;
  const cached = readSessionCache<SportsEvent[]>(cacheKey);
  if (cached) return cached;

  const responses = await Promise.allSettled(
    ESPN_SCOREBOARD_ENDPOINTS.map(async (ep) => {
      const res = await fetch(ep.url, { signal });
      if (!res.ok) return [] as SportsEvent[];
      const json = (await res.json()) as {
        leagues?: Array<{ name?: string }>;
        events?: EspnEvent[];
      };
      const leagueName = json.leagues?.[0]?.name || ep.league;
      const rawEvents = Array.isArray(json.events) ? json.events : [];

      return rawEvents.map((ev): SportsEvent => {
        const comp = ev.competitions?.[0];
        const home = comp?.competitors?.find((c) => c.homeAway === "home");
        const away = comp?.competitors?.find((c) => c.homeAway === "away");
        const state = ev.status?.type?.state;
        const statusText =
          state === "in"
            ? ev.status?.type?.shortDetail || "LIVE"
            : ev.status?.type?.shortDetail ||
              ev.status?.type?.description ||
              "Scheduled";

        return {
          idEvent: `${ep.sport}-${ev.id || ev.name || Math.random()}`,
          strEvent: ev.name || "Match",
          strSport: ep.sport,
          strLeague: leagueName,
          strHomeTeam: home?.team?.shortDisplayName || home?.team?.displayName,
          strAwayTeam: away?.team?.shortDisplayName || away?.team?.displayName,
          strHomeTeamBadge: home?.team?.logo || null,
          strAwayTeamBadge: away?.team?.logo || null,
          intHomeScore:
            state === "in" || state === "post" ? home?.score ?? null : null,
          intAwayScore:
            state === "in" || state === "post" ? away?.score ?? null : null,
          strStatus: state === "in" ? `LIVE · ${statusText}` : statusText,
          dateEvent: ev.date ? ev.date.slice(0, 10) : today,
          strTime: ev.date ? ev.date.slice(11, 16) : null,
          strVenue: comp?.venue?.fullName || null,
        };
      });
    })
  );

  if (signal?.aborted) return [];

  const merged: SportsEvent[] = [];
  const seenIds = new Set<string>();
  for (const r of responses) {
    if (r.status !== "fulfilled") continue;
    for (const ev of r.value) {
      if (!ev?.idEvent || seenIds.has(ev.idEvent)) continue;
      seenIds.add(ev.idEvent);
      merged.push(ev);
    }
  }

  // Sort: live matches first, then upcoming/recent by date/time
  merged.sort((a, b) => {
    const liveA = isLiveMatchStatus(a.strStatus) ? 1 : 0;
    const liveB = isLiveMatchStatus(b.strStatus) ? 1 : 0;
    if (liveA !== liveB) return liveB - liveA;
    return (a.dateEvent || "").localeCompare(b.dateEvent || "");
  });

  writeSessionCache(cacheKey, merged, EVENTS_TTL_MS);
  return merged;
}
