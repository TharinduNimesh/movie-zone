import { aggregateStreams, StreamEnv } from "../_shared/streamProviders";

interface StreamsContext {
  request: Request;
  env: StreamEnv;
}

export async function onRequestGet(context: StreamsContext): Promise<Response> {
  const url = new URL(context.request.url);
  const tmdbId = (url.searchParams.get("tmdbId") || "").trim();
  const imdbId = (url.searchParams.get("imdbId") || "").trim() || undefined;
  const rawType = url.searchParams.get("type");
  const type: "movie" | "tv" = rawType === "tv" ? "tv" : "movie";
  const season = parseInt(url.searchParams.get("season") || "", 10) || undefined;
  const episode = parseInt(url.searchParams.get("episode") || "", 10) || undefined;

  if (!/^\d+$/.test(tmdbId)) {
    return new Response(
      JSON.stringify({ sources: [], subtitles: [], error: "Valid numeric tmdbId is required" }),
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
    const result = await aggregateStreams(
      { tmdbId, imdbId, type, season, episode },
      context.env || {}
    );

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control":
          result.sources.length > 0
            ? "public, max-age=180, s-maxage=300"
            : "public, max-age=60",
      },
    });
  } catch {
    return new Response(JSON.stringify({ sources: [], subtitles: [] }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    });
  }
}
