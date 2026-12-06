const IMDB_GRAPHQL_URL = "https://graphql.imdb.com/";

const IMDB_VIDEO_QUERY = `
  query TitleVideos($id: ID!) {
    title(id: $id) {
      primaryVideos(first: 8) {
        edges {
          node {
            id
            name { value }
            contentType { displayName { value } }
            runtime { value }
            playbackURLs {
              url
              videoMimeType
              videoDefinition
            }
          }
        }
      }
    }
  }
`;

interface PlaybackUrl {
  url?: string;
  videoMimeType?: string;
  videoDefinition?: string;
}

interface VideoNode {
  id?: string;
  name?: { value?: string };
  contentType?: { displayName?: { value?: string } };
  runtime?: { value?: number };
  playbackURLs?: PlaybackUrl[];
}

function categoryRank(typeLabel = ""): number {
  const lower = typeLabel.toLowerCase();
  if (lower.includes("clip")) return 0;
  if (lower.includes("teaser")) return 1;
  if (lower.includes("featurette")) return 2;
  if (lower.includes("trailer")) return 3;
  return 4;
}

function pickBestMp4(urls: PlaybackUrl[] = []): PlaybackUrl | null {
  const mp4s = urls.filter(
    (u) =>
      u?.url &&
      (u.videoMimeType?.toUpperCase() === "MP4" ||
        u.url.toLowerCase().includes(".mp4"))
  );
  if (mp4s.length === 0) return null;

  // Prefer 720p for instant Reels startup, then 1080p, then SD/auto
  return (
    mp4s.find((u) => u.videoDefinition === "DEF_720p") ||
    mp4s.find((u) => u.videoDefinition === "DEF_1080p") ||
    mp4s.find((u) => u.videoDefinition === "DEF_480p") ||
    mp4s[0]
  );
}

interface ImdbVideoContext {
  request: Request;
}

export async function onRequestGet(context: ImdbVideoContext): Promise<Response> {
  const incoming = new URL(context.request.url);
  const imdbId = (incoming.searchParams.get("imdbId") || "").trim();

  if (!/^tt\d{5,10}$/i.test(imdbId)) {
    return new Response(JSON.stringify({ url: null, error: "Invalid imdbId" }), {
      status: 400,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  const cacheStorage =
    typeof caches !== "undefined"
      ? (caches as unknown as { default?: Cache }).default
      : undefined;
  const cacheKey = new Request(`https://imdb-video-cache.local/${imdbId.toLowerCase()}`, {
    method: "GET",
  });
  if (cacheStorage) {
    const cached = await cacheStorage.match(cacheKey);
    if (cached) return cached;
  }

  try {
    const res = await fetch(IMDB_GRAPHQL_URL, {
      method: "POST",
      signal: AbortSignal.timeout(6500),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        query: IMDB_VIDEO_QUERY,
        variables: { id: imdbId },
      }),
    });

    if (!res.ok) {
      return new Response(JSON.stringify({ url: null }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=300",
        },
      });
    }

    const json = (await res.json()) as {
      data?: {
        title?: {
          primaryVideos?: {
            edges?: Array<{ node?: VideoNode }>;
          };
        };
      };
    };

    const nodes = (json.data?.title?.primaryVideos?.edges || [])
      .map((e) => e?.node)
      .filter((n): n is VideoNode => Boolean(n?.playbackURLs?.length));

    nodes.sort(
      (a, b) =>
        categoryRank(a.contentType?.displayName?.value) -
        categoryRank(b.contentType?.displayName?.value)
    );

    let chosen: {
      url: string;
      mimeType: string;
      definition?: string;
      title?: string;
      durationSec?: number;
    } | null = null;

    for (const node of nodes) {
      const mp4 = pickBestMp4(node.playbackURLs);
      if (mp4?.url) {
        chosen = {
          url: mp4.url,
          mimeType: "video/mp4",
          definition: mp4.videoDefinition,
          title: node.name?.value,
          durationSec: node.runtime?.value,
        };
        break;
      }
    }

    const response = new Response(JSON.stringify(chosen ?? { url: null }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": chosen
          ? "public, max-age=1800, s-maxage=3600"
          : "public, max-age=300",
      },
    });

    if (cacheStorage && chosen) {
      await cacheStorage.put(cacheKey, response.clone());
    }

    return response;
  } catch {
    return new Response(JSON.stringify({ url: null }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      },
    });
  }
}
