// providers/consumet.js
import { ANIME, MOVIES } from "@consumet/extensions";

// --- ANIME (HiAnime) ---
export async function getAnimeEpisodeStream(animeTitle, episodeNumber = 1) {
  const hianime = new ANIME.Hianime();

  // 1. Anime eka search karanna
  const searchRes = await hianime.search(animeTitle);
  const firstMatch = searchRes.results[0];
  if (!firstMatch) return null;

  // 2. Episode list eka ganna
  const animeInfo = await hianime.fetchAnimeInfo(firstMatch.id);
  const targetEp = animeInfo.episodes.find(
    (ep) => ep.number === Number(episodeNumber)
  );
  if (!targetEp) return null;

  // 3. Raw .m3u8 stream link ekai subtitles tikayi ganna
  const streamData = await hianime.fetchEpisodeSources(targetEp.id);

  return {
    headers: streamData.headers || {}, // Referer eka meke enawa
    sources: streamData.sources, // [{ url: "https://...master.m3u8", isM3U8: true, quality: "auto" }]
    subtitles: streamData.subtitles, // [{ url: "https://...eng.vtt", lang: "English" }]
  };
}

// --- TV SERIES (FlixHQ) ---
export async function getFlixHQTvStream(tvTitle, season = 1, episode = 1) {
  const flixhq = new MOVIES.FlixHQ();

  const searchRes = await flixhq.search(tvTitle);
  const show =
    searchRes.results.find((r) => /tv|series/i.test(String(r.type || ""))) ||
    searchRes.results[0];
  if (!show) return null;

  const info = await flixhq.fetchMediaInfo(show.id);
  const episodes = Array.isArray(info.episodes) ? info.episodes : [];
  const targetEp =
    episodes.find(
      (ep) =>
        Number(ep.season) === Number(season) &&
        Number(ep.number) === Number(episode)
    ) ||
    episodes.find((ep) => Number(ep.number) === Number(episode)) ||
    episodes[0];
  if (!targetEp?.id) return null;

  const streamData = await flixhq.fetchEpisodeSources(targetEp.id, info.id);
  return {
    headers: streamData.headers || {},
    sources: streamData.sources,
    subtitles: streamData.subtitles,
  };
}

// --- MOVIES (FlixHQ) ---
export async function getFlixHQMovieStream(movieTitle) {
  const flixhq = new MOVIES.FlixHQ();

  const searchRes = await flixhq.search(movieTitle);
  const movie =
    searchRes.results.find((r) => r.type === "Movie") || searchRes.results[0];
  if (!movie) return null;

  const info = await flixhq.fetchMediaInfo(movie.id);
  const episodeId = info.episodes[0]?.id;
  if (!episodeId) return null;

  const streamData = await flixhq.fetchEpisodeSources(episodeId, info.id);
  return {
    headers: streamData.headers || {},
    sources: streamData.sources,
    subtitles: streamData.subtitles,
  };
}
