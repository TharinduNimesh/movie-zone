const EZTV_MIRROR_BASES = [
  "https://eztvx.to",
  "https://eztv.re",
  "https://eztv1.xyz",
  "https://eztv.wf",
];

interface EztvProxyContext {
  request: Request;
  params: Record<string, string | undefined>;
}

export async function onRequestGet(context: EztvProxyContext): Promise<Response> {
  const incoming = new URL(context.request.url);
  const path = context.params.path ? `/${context.params.path}` : "";

  for (const base of EZTV_MIRROR_BASES) {
    const target = new URL(`/api${path}`, base);
    target.search = incoming.search;

    try {
      const upstream = await fetch(target, {
        signal: AbortSignal.timeout(5500),
        headers: {
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "en-US,en;q=0.9",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          Referer: `${base}/`,
        },
      });

      if (!upstream.ok) continue;

      const text = await upstream.text();
      const trimmed = text.trim();
      if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) {
        continue;
      }

      return new Response(trimmed, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=300",
        },
      });
    } catch {
      // Try next EZTV mirror
    }
  }

  return new Response(
    JSON.stringify({ torrents_count: 0, torrents: [], error: "EZTV mirrors unavailable" }),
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
