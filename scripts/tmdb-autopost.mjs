import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const STATE_PATH = path.join(ROOT_DIR, ".github", "autopost-state.json");
const ENV_PATH = path.join(ROOT_DIR, ".env");

const MAX_STATE_ITEMS = 500;
const MAX_CANDIDATES_TO_CHECK = 18;
const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_IMG_BACKDROP = "https://image.tmdb.org/t/p/w1280";
const TMDB_IMG_POSTER = "https://image.tmdb.org/t/p/w780";
const YTS_BASES = ["https://yts.ag", "https://yts.lt", "https://yts.rs"];

function loadLocalEnv() {
  if (!fs.existsSync(ENV_PATH)) return;
  const raw = fs.readFileSync(ENV_PATH, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function readState() {
  try {
    if (!fs.existsSync(STATE_PATH)) {
      return { posted: [], updatedAt: null };
    }
    const parsed = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
    return {
      posted: Array.isArray(parsed.posted) ? parsed.posted : [],
      updatedAt: parsed.updatedAt || null,
    };
  } catch {
    return { posted: [], updatedAt: null };
  }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  const trimmed = state.posted.slice(-MAX_STATE_ITEMS);
  fs.writeFileSync(
    STATE_PATH,
    JSON.stringify(
      {
        posted: trimmed,
        updatedAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function truncateText(str, maxLen) {
  const clean = String(str || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced) + "…";
}

async function fetchTmdbJson(endpoint, apiKey) {
  const sep = endpoint.includes("?") ? "&" : "?";
  const url = `${TMDB_BASE}${endpoint}${sep}api_key=${encodeURIComponent(apiKey)}&language=en-US`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    throw new Error(`TMDB ${endpoint} HTTP ${res.status}`);
  }
  return res.json();
}

function formatRuntime(minutes) {
  if (!minutes || minutes <= 0) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function pickTrailerUrl(videos) {
  const list = Array.isArray(videos?.results) ? videos.results : [];
  const yt =
    list.find((v) => v.site === "YouTube" && v.type === "Trailer" && v.official) ||
    list.find((v) => v.site === "YouTube" && v.type === "Trailer") ||
    list.find((v) => v.site === "YouTube");
  return yt?.key ? `https://www.youtube.com/watch?v=${yt.key}` : null;
}

function isReleasedYet(details, mediaType) {
  const today = new Date().toISOString().slice(0, 10);
  const rawDate =
    mediaType === "movie" ? details.release_date : details.first_air_date;
  if (!rawDate || rawDate > today) return false;
  if (mediaType === "movie") {
    return details.status !== "Planned" && details.status !== "In Production";
  }
  if (details.last_episode_to_air?.air_date && details.last_episode_to_air.air_date > today) {
    return false;
  }
  return true;
}

async function checkYts(imdbId) {
  if (!imdbId) return { found: false, qualities: [], camOnly: false };
  for (const base of YTS_BASES) {
    try {
      const res = await fetch(
        `${base}/api/v2/list_movies.json?query_term=${encodeURIComponent(imdbId)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (!res.ok) continue;
      const json = await res.json();
      const movie = json?.data?.movies?.[0];
      const torrents = Array.isArray(movie?.torrents) ? movie.torrents : [];
      if (torrents.length > 0) {
        const qualities = Array.from(
          new Set(torrents.map((t) => t.quality).filter(Boolean))
        );
        const allCam = torrents.every((t) =>
          /\b(cam|hdcam|ts|telesync|tc)\b/i.test(`${t.type || ""} ${t.quality || ""}`)
        );
        return { found: true, qualities, camOnly: allCam };
      }
      return { found: false, qualities: [], camOnly: false };
    } catch {
      // try next YTS mirror
    }
  }
  return { found: false, qualities: [], camOnly: false };
}

async function checkTorrentio(imdbId, mediaType) {
  if (!imdbId) return { found: false, qualities: [], camOnly: false };
  const endpoint =
    mediaType === "tv"
      ? `https://torrentio.strem.fun/stream/series/${encodeURIComponent(imdbId)}:1:1.json`
      : `https://torrentio.strem.fun/stream/movie/${encodeURIComponent(imdbId)}.json`;
  try {
    const res = await fetch(endpoint, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { found: false, qualities: [], camOnly: false };
    const data = await res.json();
    const streams = (Array.isArray(data?.streams) ? data.streams : []).filter(
      (s) => Boolean(s?.infoHash)
    );
    if (streams.length === 0) {
      return { found: false, qualities: [], camOnly: false };
    }

    const qSet = new Set();
    let hasCleanPrint = false;
    let hasCamPrint = false;

    for (const s of streams.slice(0, 20)) {
      const title = `${s.name || ""} ${s.title || ""}`;
      if (/\b(2160p|4k)\b/i.test(title)) qSet.add("4K");
      if (/\b1080p\b/i.test(title)) qSet.add("1080p");
      if (/\b720p\b/i.test(title)) qSet.add("720p");

      if (/\b(cam|hdcam|hd-ts|hdts|telesync|ts|tc|screener|dvdscr)\b/i.test(title)) {
        hasCamPrint = true;
      } else {
        hasCleanPrint = true;
      }
    }

    return {
      found: true,
      qualities: Array.from(qSet),
      camOnly: hasCamPrint && !hasCleanPrint,
    };
  } catch {
    return { found: false, qualities: [], camOnly: false };
  }
}

async function checkEztv(imdbId, mediaType) {
  if (!imdbId || mediaType !== "tv") return { found: false };
  try {
    const numericId = imdbId.replace(/^tt/i, "");
    const res = await fetch(
      `https://eztvx.to/api/get-torrents?imdb_id=${encodeURIComponent(numericId)}&limit=10`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return { found: false };
    const data = await res.json();
    return { found: Array.isArray(data?.torrents) && data.torrents.length > 0 };
  } catch {
    return { found: false };
  }
}

let cachedExtractPStream = undefined;
async function checkDirectStream(tmdbId, title, releaseYear, mediaType) {
  if (cachedExtractPStream === undefined) {
    try {
      const mod = await import("../providers/pstream.js");
      cachedExtractPStream = mod.extractPStream || null;
    } catch {
      cachedExtractPStream = null;
    }
  }
  if (!cachedExtractPStream) return { found: false };

  try {
    const result = await Promise.race([
      cachedExtractPStream({
        tmdbId,
        title,
        releaseYear,
        type: mediaType,
        season: 1,
        episode: 1,
      }),
      new Promise((resolve) => setTimeout(() => resolve(null), 9000)),
    ]);
    return { found: Boolean(result?.sources?.length) };
  } catch {
    return { found: false };
  }
}

let cachedExtractEmbed = undefined;
let embedProbeCount = 0;
const MAX_EMBED_PROBES_PER_RUN = 5;

async function checkEmbedStream(tmdbId, mediaType, tryVidSrc) {
  if (embedProbeCount >= MAX_EMBED_PROBES_PER_RUN) {
    return { found: false, provider: null };
  }
  if (cachedExtractEmbed === undefined) {
    try {
      const mod = await import("../providers/embedExtractor.js");
      cachedExtractEmbed = mod.extractM3u8FromEmbed || null;
    } catch {
      cachedExtractEmbed = null;
    }
  }
  if (!cachedExtractEmbed) return { found: false, provider: null };

  const pathSeg = mediaType === "tv" ? `tv/${tmdbId}/1/1` : `movie/${tmdbId}`;
  const urls = tryVidSrc
    ? [`https://vidlink.pro/${pathSeg}`, `https://vidsrc.to/embed/${pathSeg}`]
    : [`https://vidlink.pro/${pathSeg}`];

  for (const embedUrl of urls) {
    if (embedProbeCount >= MAX_EMBED_PROBES_PER_RUN) break;
    embedProbeCount++;
    try {
      const res = await Promise.race([
        cachedExtractEmbed(embedUrl),
        new Promise((resolve) => setTimeout(() => resolve(null), 28000)),
      ]);
      if (res?.url || res?.sources?.length) {
        return {
          found: true,
          provider: embedUrl.includes("vidlink") ? "VidLink" : "VidSrc",
        };
      }
    } catch {
      // Try next embed server
    }
  }

  return { found: false, provider: null };
}

async function verifyAvailability(details, mediaType) {
  if (!isReleasedYet(details, mediaType)) {
    return { available: false, reason: "not_released_yet" };
  }

  const imdbId = details.external_ids?.imdb_id || null;
  const title = details.title || details.name || "";
  const rawDate = details.release_date || details.first_air_date || "";
  const year = rawDate ? parseInt(rawDate.slice(0, 4), 10) : undefined;

  const [yts, torrentio, eztv, direct] = await Promise.all([
    mediaType === "movie"
      ? checkYts(imdbId)
      : Promise.resolve({ found: false, qualities: [], camOnly: false }),
    checkTorrentio(imdbId, mediaType),
    checkEztv(imdbId, mediaType),
    checkDirectStream(details.id, title, year, mediaType),
  ]);

  const hasAnyTorrent = yts.found || torrentio.found || eztv.found;
  let hasEmbedDirect = false;
  let embedProvider = null;

  if (!direct.found) {
    const embed = await checkEmbedStream(details.id, mediaType, !hasAnyTorrent);
    hasEmbedDirect = embed.found;
    embedProvider = embed.provider;
  }

  const hasAnyDirect = direct.found || hasEmbedDirect;
  if (!hasAnyTorrent && !hasAnyDirect) {
    return { available: false, reason: "no_cam_or_direct_yet" };
  }

  const qualities = Array.from(new Set([...yts.qualities, ...torrentio.qualities]));
  const isCamOnly =
    hasAnyTorrent &&
    ((yts.found && yts.camOnly && !torrentio.found) ||
      (torrentio.found && torrentio.camOnly && !yts.found) ||
      (yts.found && yts.camOnly && torrentio.found && torrentio.camOnly));

  const tags = [];
  if (hasAnyDirect) {
    tags.push(embedProvider && !direct.found ? `Direct Play (${embedProvider})` : "Direct Play");
  }
  if (isCamOnly) {
    tags.push("CAM / TS Print");
  } else if (qualities.length > 0) {
    tags.push(`${qualities.slice(0, 3).join(" / ")} HD`);
  } else if (hasAnyTorrent) {
    tags.push("Torrent Download");
  }

  return {
    available: true,
    isCamOnly,
    hasDirect: hasAnyDirect,
    availabilityLabel: tags.join(" · "),
  };
}

async function gatherCandidates(apiKey, postedSet) {
  const [trendMovies, nowPlaying, trendTv, onAirTv] = await Promise.all([
    fetchTmdbJson("/trending/movie/day", apiKey),
    fetchTmdbJson("/movie/now_playing?page=1", apiKey),
    fetchTmdbJson("/trending/tv/day", apiKey),
    fetchTmdbJson("/tv/on_the_air?page=1", apiKey),
  ]);

  const normalize = (items, mediaType) =>
    (Array.isArray(items) ? items : []).map((item) => ({
      ...item,
      media_type: mediaType,
      key: `${mediaType}:${item.id}`,
    }));

  const isQualityCandidate = (item) => {
    const title = item.title || item.name;
    if (!title || !item.overview || item.adult) return false;
    if (!item.backdrop_path && !item.poster_path) return false;
    if (postedSet.has(item.key)) return false;
    const rating = Number(item.vote_average || 0);
    const votes = Number(item.vote_count || 0);
    return votes >= 20 && rating >= 5.5;
  };

  const dedupe = (list) => {
    const seen = new Set();
    return list.filter((item) => {
      if (!isQualityCandidate(item) || seen.has(item.key)) return false;
      seen.add(item.key);
      return true;
    });
  };

  const moviePool = dedupe([
    ...normalize(trendMovies.results, "movie"),
    ...normalize(nowPlaying.results, "movie"),
  ]);
  const tvPool = dedupe([
    ...normalize(trendTv.results, "tv"),
    ...normalize(onAirTv.results, "tv"),
  ]);

  // Interleave Movie and TV candidates for balanced checks
  const interleaved = [];
  let mIdx = 0;
  let tIdx = 0;
  while (
    interleaved.length < MAX_CANDIDATES_TO_CHECK &&
    (mIdx < moviePool.length || tIdx < tvPool.length)
  ) {
    if (mIdx < moviePool.length) interleaved.push(moviePool[mIdx++]);
    if (tIdx < tvPool.length && interleaved.length < MAX_CANDIDATES_TO_CHECK) {
      interleaved.push(tvPool[tIdx++]);
    }
  }
  return interleaved;
}

function buildEnrichedItem(candidate, details, availability, siteUrl, mirrorUrl) {
  const isMovie = candidate.media_type === "movie";
  const title = details.title || details.name || candidate.title || candidate.name;
  const rawDate = details.release_date || details.first_air_date || "";
  const year = rawDate ? rawDate.slice(0, 4) : "";
  const rating = details.vote_average ? Number(details.vote_average).toFixed(1) : null;
  const genres = (Array.isArray(details.genres) ? details.genres : [])
    .slice(0, 3)
    .map((g) => g.name)
    .filter(Boolean);

  const metaParts = [];
  if (rating && Number(rating) > 0) metaParts.push(`⭐ ${rating}/10`);
  metaParts.push(isMovie ? "🎬 Movie" : "📺 TV Series");
  if (isMovie && details.runtime) {
    const rt = formatRuntime(details.runtime);
    if (rt) metaParts.push(`⏱️ ${rt}`);
  } else if (!isMovie && details.number_of_seasons) {
    metaParts.push(
      `📚 ${details.number_of_seasons} ${
        details.number_of_seasons === 1 ? "Season" : "Seasons"
      }`
    );
  }

  const imageUrl = details.backdrop_path
    ? `${TMDB_IMG_BACKDROP}${details.backdrop_path}`
    : `${TMDB_IMG_POSTER}${details.poster_path}`;
  const posterThumbUrl = details.poster_path
    ? `${TMDB_IMG_POSTER}${details.poster_path}`
    : imageUrl;

  const watchUrl = `${siteUrl.replace(/\/+$/, "")}/info/${candidate.media_type}/${candidate.id}`;
  const mirrorWatchUrl = `${mirrorUrl.replace(/\/+$/, "")}/info/${candidate.media_type}/${candidate.id}`;
  const trailerUrl = pickTrailerUrl(details.videos);
  const overview = truncateText(details.overview || candidate.overview, 260);

  return {
    key: candidate.key,
    mediaType: candidate.media_type,
    id: candidate.id,
    title,
    year,
    rating,
    genres,
    metaLine: metaParts.join("  |  "),
    availabilityLabel: availability.availabilityLabel,
    isCamOnly: availability.isCamOnly,
    overview,
    imageUrl,
    posterThumbUrl,
    watchUrl,
    mirrorWatchUrl,
    trailerUrl,
  };
}

function buildTelegramPayload(item, chatId) {
  const header = item.year
    ? `${item.mediaType === "movie" ? "🎬" : "📺"} <b>${escapeHtml(item.title)} (${escapeHtml(item.year)})</b>`
    : `${item.mediaType === "movie" ? "🎬" : "📺"} <b>${escapeHtml(item.title)}</b>`;

  const lines = [header, ""];
  if (item.metaLine) lines.push(escapeHtml(item.metaLine));
  if (item.genres.length > 0) {
    lines.push(`🎭 ${escapeHtml(item.genres.join(" · "))}`);
  }
  lines.push(
    `${item.isCamOnly ? "📹" : "📀"} Available: <b>${escapeHtml(item.availabilityLabel)}</b>`
  );
  lines.push("🗣️ Subtitles: English + One-Click AI සිංහල");
  lines.push("");
  lines.push(`📝 ${escapeHtml(item.overview)}`);
  lines.push("");
  lines.push(
    `🌐 <a href="${item.watchUrl}">Watch on MovieZone</a>  •  💬 <a href="https://discord.gg/HdNtzXg22">Discord</a>`
  );

  const caption = lines.join("\n").slice(0, 1020);
  const inlineKeyboard = [
    [
      { text: "▶️ Watch Now", url: item.watchUrl },
      { text: "🪞 Mirror", url: item.mirrorWatchUrl },
    ],
  ];
  if (item.trailerUrl) {
    inlineKeyboard.push([{ text: "🎞️ Watch Trailer", url: item.trailerUrl }]);
  }

  return {
    chat_id: chatId,
    photo: item.imageUrl,
    caption,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: inlineKeyboard },
  };
}

async function postToTelegram(item, botToken, chatId) {
  const payload = buildTelegramPayload(item, chatId);
  const res = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendPhoto`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(
      `Telegram sendPhoto failed (${res.status}): ${data.description || "unknown error"}`
    );
  }
  return data;
}

function buildDiscordPayload(item, siteUrl) {
  const titleText = item.year ? `${item.title} (${item.year})` : item.title;
  const links = [
    `[▶️ Watch Now](${item.watchUrl})`,
    `[🪞 Mirror](${item.mirrorWatchUrl})`,
  ];
  if (item.trailerUrl) links.push(`[🎞️ Trailer](${item.trailerUrl})`);
  links.push(`[📢 Telegram](https://t.me/MovieZoneOfficialChannel)`);

  return {
    username: "MovieZone Drops",
    avatar_url: `${siteUrl.replace(/\/+$/, "")}/icon.png`,
    embeds: [
      {
        author: {
          name: `MovieZone • New ${item.mediaType === "movie" ? "Movie" : "TV Series"} Drop`,
          url: siteUrl,
          icon_url: `${siteUrl.replace(/\/+$/, "")}/icon.png`,
        },
        title: titleText,
        url: item.watchUrl,
        description: `${item.overview}\n\n${links.join("  •  ")}`,
        color: 0xdc2626,
        fields: [
          {
            name: "Rating",
            value: item.rating ? `⭐ ${item.rating} / 10` : "N/A",
            inline: true,
          },
          {
            name: "Available",
            value: item.availabilityLabel || "Ready",
            inline: true,
          },
          {
            name: "Subtitles",
            value: "English + AI සිංහල",
            inline: true,
          },
        ],
        image: { url: item.imageUrl },
        thumbnail: { url: item.posterThumbUrl },
        footer: {
          text: "movies.eversoft.lk • movie-zone.pages.dev",
        },
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

async function postToDiscord(item, webhookUrl, siteUrl) {
  const payload = buildDiscordPayload(item, siteUrl);
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Discord webhook failed (${res.status}): ${errText.slice(0, 200)}`);
  }
}

async function main() {
  loadLocalEnv();

  const isDryRun =
    process.argv.includes("--dry-run") || process.env.DRY_RUN === "true";
  const apiKey = (
    process.env.TMDB_API_KEY ||
    process.env.VITE_TMDB_API_KEY ||
    ""
  ).trim();
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (
    process.env.TELEGRAM_CHAT_ID || "@MovieZoneOfficialChannel"
  ).trim();
  const discordWebhookUrl = (process.env.DISCORD_WEBHOOK_URL || "").trim();
  const siteUrl = (process.env.SITE_URL || "https://movies.eversoft.lk").trim();
  const mirrorUrl = (
    process.env.MIRROR_URL || "https://movie-zone.pages.dev"
  ).trim();
  const maxPosts = Math.max(
    1,
    Math.min(5, parseInt(process.env.MAX_POSTS_PER_RUN || "2", 10) || 2)
  );

  if (!apiKey) {
    console.error("Missing TMDB_API_KEY (or VITE_TMDB_API_KEY).");
    process.exit(1);
  }

  if (!isDryRun && !botToken && !discordWebhookUrl) {
    console.error(
      "Missing TELEGRAM_BOT_TOKEN and DISCORD_WEBHOOK_URL. Configure at least one target (or run with --dry-run)."
    );
    process.exit(1);
  }

  const state = readState();
  const postedSet = new Set(state.posted);
  const candidates = await gatherCandidates(apiKey, postedSet);

  const verifiedItems = [];
  const spareItems = [];
  for (const candidate of candidates) {
    if (verifiedItems.length >= maxPosts) break;

    // Defer a 2nd item of the same mediaType until we've checked for an opposite-type match
    const alreadyHasSameType =
      maxPosts >= 2 &&
      verifiedItems.some((v) => v.mediaType === candidate.media_type);
    if (alreadyHasSameType && spareItems.length >= maxPosts) {
      continue;
    }

    try {
      const details = await fetchTmdbJson(
        `/${candidate.media_type}/${candidate.id}?append_to_response=videos,external_ids`,
        apiKey
      );
      const availability = await verifyAvailability(details, candidate.media_type);
      if (!availability.available) {
        console.log(
          `[Skip] ${candidate.key} (${details.title || details.name}): ${availability.reason}`
        );
        continue;
      }

      const enriched = buildEnrichedItem(
        candidate,
        details,
        availability,
        siteUrl,
        mirrorUrl
      );
      if (alreadyHasSameType) {
        spareItems.push(enriched);
      } else {
        verifiedItems.push(enriched);
      }
    } catch (err) {
      console.warn(
        `[Warn] Failed check for ${candidate.key}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  while (verifiedItems.length < maxPosts && spareItems.length > 0) {
    verifiedItems.push(spareItems.shift());
  }

  if (verifiedItems.length === 0) {
    console.log("No verified watchable TMDB titles found right now.");
    return;
  }

  console.log(
    `Verified ${verifiedItems.length} watchable title(s): ${verifiedItems
      .map((p) => `${p.key} [${p.availabilityLabel}]`)
      .join(", ")}`
  );

  let postedAny = false;
  for (const enriched of verifiedItems) {
    if (isDryRun) {
      console.log("\n--- DRY RUN PREVIEW ---");
      console.log("Title:", `${enriched.title} (${enriched.year})`);
      console.log("Available:", enriched.availabilityLabel);
      console.log("Image:", enriched.imageUrl);
      console.log("Watch:", enriched.watchUrl);
      console.log("Trailer:", enriched.trailerUrl || "none");
      console.log("Telegram Caption:\n" + buildTelegramPayload(enriched, chatId).caption);
      continue;
    }

    let delivered = false;
    if (botToken) {
      await postToTelegram(enriched, botToken, chatId);
      console.log(`[Telegram] Posted ${enriched.key} (${enriched.title})`);
      delivered = true;
    }
    if (discordWebhookUrl) {
      await postToDiscord(enriched, discordWebhookUrl, siteUrl);
      console.log(`[Discord] Posted ${enriched.key} (${enriched.title})`);
      delivered = true;
    }

    if (delivered) {
      state.posted.push(enriched.key);
      postedAny = true;
    }
  }

  if (!isDryRun && postedAny) {
    saveState(state);
    console.log(`Updated ${STATE_PATH}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Autopost failed:", err);
    process.exit(1);
  });
