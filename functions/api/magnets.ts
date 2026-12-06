interface MagnetsContext {
  request: Request;
}

const TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://exodus.desync.com:6969/announce",
]
  .map((tr) => `&tr=${encodeURIComponent(tr)}`)
  .join("");

interface TorrentioStream {
  name?: string;
  title?: string;
  infoHash?: string;
}

interface EztvItem {
  filename?: string;
  season?: number | string;
  episode?: number | string;
  seeds?: number;
  size_bytes?: number;
  magnet_url?: string;
}

export async function onRequestGet(context: MagnetsContext): Promise<Response> {
  const url = new URL(context.request.url);
  const imdbId = (url.searchParams.get("imdbId") || "").trim();
  const type = url.searchParams.get("type") === "tv" ? "tv" : "movie";
  const season = parseInt(url.searchParams.get("season") || "1", 10) || 1;
  const episode = parseInt(url.searchParams.get("episode") || "1", 10) || 1;

  if (!/^tt\d{5,10}$/i.test(imdbId)) {
    return new Response(
      JSON.stringify({ magnets: [], error: "Valid imdbId (tt...) is required" }),
      {
        status: 400,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }

  try {
    const endpoint =
      type === "tv"
        ? `https://torrentio.strem.fun/stream/series/${imdbId}:${season}:${episode}.json`
        : `https://torrentio.strem.fun/stream/movie/${imdbId}.json`;

    const res = await fetch(endpoint, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(6000),
    });

    let magnets: Array<Record<string, unknown>> = [];
    if (res.ok) {
      const data = (await res.json()) as { streams?: TorrentioStream[] };
      magnets = (data.streams || [])
        .filter((item) => Boolean(item.infoHash))
        .slice(0, 15)
        .map((item) => {
          const title = item.title?.split("\n")[0] || "Torrent";
          return {
            name: item.name || "Torrentio",
            details: item.title || "",
            infoHash: item.infoHash,
            magnet: `magnet:?xt=urn:btih:${item.infoHash}&dn=${encodeURIComponent(
              title
            )}${TRACKERS}`,
          };
        });
    }

    // EZTV backup for TV episodes when Torrentio returns nothing
    if (magnets.length === 0 && type === "tv") {
      const numericId = imdbId.replace(/^tt/i, "");
      const eztvRes = await fetch(
        `https://eztvx.to/api/get-torrents?imdb_id=${numericId}&limit=100`,
        { signal: AbortSignal.timeout(6000) }
      );
      if (eztvRes.ok) {
        const eztvData = (await eztvRes.json()) as { torrents?: EztvItem[] };
        magnets = (eztvData.torrents || [])
          .filter(
            (t) =>
              Number(t.season) === season && Number(t.episode) === episode
          )
          .sort((a, b) => (b.seeds || 0) - (a.seeds || 0))
          .slice(0, 10)
          .map((t) => ({
            name: "EZTV",
            details: `${t.filename || "Episode"}\n👤 ${t.seeds || 0} 💾 ${Math.round(
              (t.size_bytes || 0) / (1024 * 1024)
            )} MB`,
            title: t.filename,
            seeds: t.seeds || 0,
            sizeMB: Math.round((t.size_bytes || 0) / (1024 * 1024)),
            magnet: t.magnet_url || "",
          }));
      }
    }

    return new Response(JSON.stringify({ magnets }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control":
          magnets.length > 0
            ? "public, max-age=300, s-maxage=600"
            : "public, max-age=60",
      },
    });
  } catch {
    return new Response(JSON.stringify({ magnets: [] }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    });
  }
}
