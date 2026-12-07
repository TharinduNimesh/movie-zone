import {
  MediaAdapterEnv,
  resolveAuthorizedMedia,
} from "../../../_shared/mediaAdapters";

interface MediaEndpointContext {
  request: Request;
  params: { type?: string; id?: string };
  env: MediaAdapterEnv;
}

export async function onRequestGet(
  context: MediaEndpointContext
): Promise<Response> {
  const rawType = context.params.type;
  const mediaId = (context.params.id || "").trim();

  if ((rawType !== "movie" && rawType !== "tv") || !/^\d+$/.test(mediaId)) {
    return new Response(
      JSON.stringify({
        sources: [],
        subtitles: [],
        error: "Expected /api/media/movie/:id or /api/media/tv/:id",
      }),
      {
        status: 400,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }

  const url = new URL(context.request.url);
  const season = parseInt(url.searchParams.get("season") || "", 10) || undefined;
  const episode =
    parseInt(url.searchParams.get("episode") || "", 10) || undefined;

  try {
    const result = await resolveAuthorizedMedia(
      { mediaId, type: rawType, season, episode },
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
