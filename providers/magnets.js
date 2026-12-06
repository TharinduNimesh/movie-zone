// providers/magnets.js
const TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://exodus.desync.com:6969/announce",
]
  .map((tr) => `&tr=${encodeURIComponent(tr)}`)
  .join("");

// Option A: Torrentio JSON API (Fastest — Movies & TV dekama puluwan)
export async function getTorrentioMagnets({ imdbId, type, season, episode }) {
  const endpoint =
    type === "tv"
      ? `https://torrentio.strem.fun/stream/series/${imdbId}:${season}:${episode}.json`
      : `https://torrentio.strem.fun/stream/movie/${imdbId}.json`;

  const res = await fetch(endpoint, {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(6000),
  });

  if (!res.ok) return [];
  const data = await res.json();

  return (data.streams || []).slice(0, 15).map((item) => {
    const title = item.title?.split("\n")[0] || "Torrent";
    return {
      name: item.name, // e.g. "Torrentio\n1080p"
      details: item.title, // Quality, size, seeders info
      infoHash: item.infoHash,
      magnet: `magnet:?xt=urn:btih:${item.infoHash}&dn=${encodeURIComponent(title)}${TRACKERS}`,
    };
  });
}

// Option B: EZTV API (TV Series walata Backup)
export async function getEztvMagnets(imdbId, season, episode) {
  const numericId = imdbId.replace("tt", "");
  const res = await fetch(
    `https://eztvx.to/api/get-torrents?imdb_id=${numericId}&limit=100`,
    { signal: AbortSignal.timeout(6000) }
  );

  if (!res.ok) return [];
  const data = await res.json();

  return (data.torrents || [])
    .filter(
      (t) =>
        Number(t.season) === Number(season) &&
        Number(t.episode) === Number(episode)
    )
    .sort((a, b) => b.seeds - a.seeds)
    .slice(0, 10)
    .map((t) => ({
      title: t.filename,
      seeds: t.seeds,
      sizeMB: Math.round(t.size_bytes / (1024 * 1024)),
      magnet: t.magnet_url,
    }));
}
