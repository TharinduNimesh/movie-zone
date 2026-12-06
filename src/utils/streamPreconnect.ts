const preconnectedOrigins = new Set<string>();

/**
 * Safely injects deduplicated <link rel="preconnect"> and <link rel="dns-prefetch">
 * into document.head (React 18 does not hoist <link> from component JSX).
 */
export function preconnectOrigin(urlOrOrigin: string | null | undefined): void {
  if (!urlOrOrigin || typeof document === "undefined") return;
  let origin: string;
  try {
    origin = new URL(urlOrOrigin).origin;
  } catch {
    return;
  }
  if (!origin || origin === "null" || preconnectedOrigins.has(origin)) return;
  preconnectedOrigins.add(origin);

  const head = document.head;
  if (!head) return;

  const dns = document.createElement("link");
  dns.rel = "dns-prefetch";
  dns.href = origin;
  head.appendChild(dns);

  const preconnect = document.createElement("link");
  preconnect.rel = "preconnect";
  preconnect.href = origin;
  preconnect.crossOrigin = "anonymous";
  head.appendChild(preconnect);
}

/**
 * Extracts a YouTube video ID from an embed/watch/short URL or bare ID.
 */
export function extractYouTubeId(urlOrId: string): string | null {
  if (!urlOrId) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(urlOrId)) return urlOrId;
  try {
    const u = new URL(urlOrId);
    const host = u.hostname.replace(/^www\./, "");
    if (host === "youtu.be") {
      return u.pathname.slice(1).split("/")[0] || null;
    }
    if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "m.youtube.com") {
      if (u.pathname.startsWith("/embed/")) {
        return u.pathname.replace("/embed/", "").split("/")[0] || null;
      }
      const v = u.searchParams.get("v");
      if (v) return v;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Builds a fast, privacy-enhanced YouTube trailer embed URL with autoplay & clean chrome.
 */
export function buildYouTubeTrailerUrl(videoIdOrUrl: string): string {
  const id = extractYouTubeId(videoIdOrUrl);
  if (!id) return videoIdOrUrl;
  return `https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3`;
}

export function getYouTubePosterUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
