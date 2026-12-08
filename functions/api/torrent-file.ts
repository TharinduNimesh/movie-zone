interface TorrentFileContext {
  request: Request;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
    .replace(/\s+/g, ".")
    .replace(/\.+/g, ".")
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 120);
  return cleaned || "movie";
}

function buildCandidateUrls(rawUrl: string, rawHash: string): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const add = (u: string) => {
    if (u && /^https?:\/\//i.test(u) && !seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  };

  let hash = rawHash.trim();
  if (!/^[a-fA-F0-9]{32,40}$/.test(hash)) {
    const match = rawUrl.match(/([a-fA-F0-9]{40})/);
    if (match) hash = match[1];
  }

  if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
    add(rawUrl);
    const ytsMatch = rawUrl.match(/\/torrent\/download\/([a-fA-F0-9]{32,40})/i);
    if (ytsMatch) {
      add(`https://yts.ag/torrent/download/${ytsMatch[1]}`);
      add(`https://yts.lt/torrent/download/${ytsMatch[1]}`);
      add(`https://yts.rs/torrent/download/${ytsMatch[1]}`);
    }
  }

  if (/^[a-fA-F0-9]{32,40}$/.test(hash)) {
    add(`https://itorrents.org/torrent/${hash.toUpperCase()}.torrent`);
    add(`https://yts.ag/torrent/download/${hash.toUpperCase()}`);
    add(`https://yts.lt/torrent/download/${hash.toUpperCase()}`);
  }

  return urls;
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context: TorrentFileContext): Promise<Response> {
  const reqUrl = new URL(context.request.url);
  const rawUrl = (reqUrl.searchParams.get("url") || "").trim();
  const rawHash = (reqUrl.searchParams.get("hash") || "").trim();
  const rawName = (reqUrl.searchParams.get("name") || "movie").trim();

  const candidates = buildCandidateUrls(rawUrl, rawHash);
  if (candidates.length === 0) {
    return new Response(JSON.stringify({ error: "Missing valid torrent url or hash" }), {
      status: 400,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  }

  for (const target of candidates) {
    try {
      const upstream = await fetch(target, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          Accept: "application/x-bittorrent, application/octet-stream, */*",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) continue;

      const buf = await upstream.arrayBuffer();
      const bytes = new Uint8Array(buf);
      // Valid bencoded .torrent files start with 'd' (0x64)
      if (bytes.length < 100 || bytes[0] !== 0x64) {
        continue;
      }

      const fileName = `${sanitizeFileName(rawName)}.torrent`;
      return new Response(buf, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/x-bittorrent",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "public, max-age=3600",
        },
      });
    } catch {
      // Try next mirror
    }
  }

  return new Response(JSON.stringify({ error: "Torrent file not cached on mirrors" }), {
    status: 404,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
