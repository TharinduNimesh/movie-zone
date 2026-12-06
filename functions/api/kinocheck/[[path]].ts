const KINOCHECK_ORIGIN = "https://api.kinocheck.com";

const ALLOWED_PATH_PREFIXES = [
  "trailers/trending",
  "trailers/latest",
  "movies",
  "shows",
];

interface KinoCheckContext {
  request: Request;
  params: { path?: string | string[] };
  env: { KINOCHECK_API_KEY?: string };
}

export async function onRequestGet(context: KinoCheckContext): Promise<Response> {
  const rawPath = Array.isArray(context.params.path)
    ? context.params.path.join("/")
    : context.params.path || "";
  const cleanPath = rawPath.replace(/^\/+|\/+$/g, "");

  const isAllowed = ALLOWED_PATH_PREFIXES.some(
    (prefix) => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`)
  );
  if (!isAllowed) {
    return new Response(JSON.stringify({ error: "Unsupported KinoCheck endpoint" }), {
      status: 400,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  const incoming = new URL(context.request.url);
  const target = new URL(`/${cleanPath}`, KINOCHECK_ORIGIN);
  target.search = incoming.search;

  // Check Cloudflare edge cache first to stay well within KinoCheck's daily quota
  const cacheStorage = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey = new Request(target.toString(), { method: "GET" });
  if (cacheStorage) {
    const cached = await cacheStorage.match(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const upstreamHeaders: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "MovieZone/1.0 (+https://movie-zone.pages.dev)",
  };
  if (context.env?.KINOCHECK_API_KEY) {
    upstreamHeaders["X-API-Key"] = context.env.KINOCHECK_API_KEY;
  }

  try {
    const upstream = await fetch(target.toString(), {
      signal: AbortSignal.timeout(7000),
      headers: upstreamHeaders,
    });

    if (!upstream.ok) {
      return new Response(
        JSON.stringify({ error: `KinoCheck HTTP ${upstream.status}` }),
        {
          status: upstream.status,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const body = await upstream.text();
    const response = new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=900, s-maxage=1800",
      },
    });

    if (cacheStorage) {
      await cacheStorage.put(cacheKey, response.clone());
    }

    return response;
  } catch {
    return new Response(
      JSON.stringify({ error: "KinoCheck service unavailable" }),
      {
        status: 502,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
