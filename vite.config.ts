import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

function mediaDevPlugin(): Plugin {
  return {
    name: 'media-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/media', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        try {
          const parsed = new URL(req.url || '', 'http://localhost');
          const segments = parsed.pathname.split('/').filter(Boolean);
          const type = segments[0];
          const mediaId = segments[1] || '';

          if ((type !== 'movie' && type !== 'tv') || !/^\d+$/.test(mediaId)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ sources: [], subtitles: [], error: 'Invalid media route' }));
            return;
          }

          const season = parsed.searchParams.get('season');
          const episode = parsed.searchParams.get('episode');
          const sources: Array<{
            id: string;
            label: string;
            url: string;
            format: 'hls' | 'mp4';
            quality: string;
          }> = [];
          const subtitles: Array<{ lang: string; label: string; url: string }> = [];

          // R2 / S3 static HLS check if configured
          const r2Base = (process.env.MEDIA_R2_BASE_URL || '').replace(/\/+$/, '');
          if (r2Base) {
            const rel =
              type === 'tv' && season && episode
                ? `tv/${mediaId}/s${season}e${episode}`
                : `movie/${mediaId}`;
            const hlsUrl = `${r2Base}/${rel}/master.m3u8`;
            try {
              const head = await fetch(hlsUrl, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
              if (head.ok) {
                sources.push({
                  id: 'r2-primary-hls',
                  label: 'Primary CDN (HLS)',
                  url: hlsUrl,
                  format: 'hls',
                  quality: '1080p',
                });
              }
            } catch {
              // Skip if unreachable
            }
          }

          // Configured authorized JSON APIs
          const apiUrls = (process.env.MEDIA_API_URLS || process.env.STREAM_API_URLS || '')
            .split(',')
            .map((u) => u.trim())
            .filter((u) => u.startsWith('https://') || u.startsWith('http://'));
          const apiKey = process.env.MEDIA_API_KEY || process.env.STREAM_API_KEY;

          if (apiUrls.length > 0) {
            const settled = await Promise.allSettled(
              apiUrls.map(async (baseUrl) => {
                const target = new URL(baseUrl);
                target.searchParams.set('mediaId', mediaId);
                target.searchParams.set('tmdbId', mediaId);
                target.searchParams.set('type', type);
                if (type === 'tv' && season) target.searchParams.set('season', season);
                if (type === 'tv' && episode) target.searchParams.set('episode', episode);
                const upstream = await fetch(target.toString(), {
                  signal: AbortSignal.timeout(5000),
                  headers: {
                    Accept: 'application/json',
                    ...(apiKey ? { 'X-API-Key': apiKey } : {}),
                  },
                });
                if (!upstream.ok) return { sources: [], subtitles: [] };
                return (await upstream.json()) as {
                  sources?: Array<{ id?: string; label?: string; url?: string; format?: string; type?: string; quality?: string }>;
                  subtitles?: Array<{ lang?: string; label?: string; url?: string }>;
                };
              })
            );

            for (const r of settled) {
              if (r.status !== 'fulfilled') continue;
              for (const s of r.value.sources || []) {
                if (!s.url) continue;
                sources.push({
                  id: s.id || `cdn-${sources.length + 1}`,
                  label: s.label || `CDN (${s.quality || 'Auto'})`,
                  url: s.url,
                  format: s.format === 'mp4' || s.type === 'mp4' || /\.mp4(\?.*)?$/i.test(s.url) ? 'mp4' : 'hls',
                  quality: s.quality || 'Auto',
                });
              }
              for (const sub of r.value.subtitles || []) {
                if (!sub.url) continue;
                subtitles.push({
                  lang: sub.lang || 'en',
                  label: sub.label || sub.lang || 'English',
                  url: sub.url,
                });
              }
            }
          }

          res.end(JSON.stringify({ sources, subtitles }));
        } catch {
          res.end(JSON.stringify({ sources: [], subtitles: [] }));
        }
      });
    },
  };
}

function streamsDevPlugin(): Plugin {
  return {
    name: 'streams-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/streams', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        try {
          const parsed = new URL(req.url || '', 'http://localhost');
          const tmdbId = (parsed.searchParams.get('tmdbId') || '').trim();
          if (!/^\d+$/.test(tmdbId)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ sources: [], subtitles: [], error: 'Invalid tmdbId' }));
            return;
          }

          const configuredUrls = (process.env.STREAM_API_URLS || '')
            .split(',')
            .map((u) => u.trim())
            .filter((u) => u.startsWith('https://') || u.startsWith('http://'));

          if (configuredUrls.length === 0) {
            res.end(JSON.stringify({ sources: [], subtitles: [] }));
            return;
          }

          const apiKey = process.env.STREAM_API_KEY;
          const settled = await Promise.allSettled(
            configuredUrls.map(async (baseUrl, idx) => {
              const target = new URL(baseUrl);
              parsed.searchParams.forEach((v, k) => target.searchParams.set(k, v));
              const upstream = await fetch(target.toString(), {
                signal: AbortSignal.timeout(5000),
                headers: {
                  Accept: 'application/json',
                  ...(apiKey ? { 'X-API-Key': apiKey } : {}),
                },
              });
              if (!upstream.ok) return { sources: [], subtitles: [] };
              const json = (await upstream.json()) as {
                sources?: Array<Record<string, unknown>>;
                subtitles?: Array<Record<string, unknown>>;
              };
              const provider = target.hostname.replace(/^www\./, '');
              return {
                sources: (json.sources || [])
                  .filter((s) => typeof (s.url || s.file) === 'string')
                  .map((s, i) => {
                    const url = String(s.url || s.file);
                    const quality = String(s.quality || 'Auto');
                    return {
                      id: String(s.id || `source-${idx + 1}-${i + 1}`),
                      provider: String(s.provider || provider),
                      label: String(s.label || s.name || `${provider} ${quality}`),
                      url,
                      type: s.type === 'mp4' || /\.mp4(\?.*)?$/i.test(url) ? 'mp4' : 'hls',
                      quality,
                      ...(s.headers ? { headers: s.headers } : {}),
                    };
                  }),
                subtitles: (json.subtitles || [])
                  .filter((t) => typeof (t.url || t.file) === 'string')
                  .map((t) => ({
                    lang: String(t.lang || t.language || 'en').slice(0, 8),
                    label: String(t.label || t.lang || 'English'),
                    url: String(t.url || t.file),
                  })),
              };
            })
          );

          const sources: unknown[] = [];
          const subtitles: unknown[] = [];
          for (const r of settled) {
            if (r.status !== 'fulfilled') continue;
            sources.push(...r.value.sources);
            subtitles.push(...r.value.subtitles);
          }
          res.end(JSON.stringify({ sources, subtitles }));
        } catch {
          res.end(JSON.stringify({ sources: [], subtitles: [] }));
        }
      });
    },
  };
}

function imdbVideoDevPlugin(): Plugin {
  const QUERY = `
    query TitleVideos($id: ID!) {
      title(id: $id) {
        primaryVideos(first: 8) {
          edges {
            node {
              name { value }
              contentType { displayName { value } }
              runtime { value }
              playbackURLs { url videoMimeType videoDefinition }
            }
          }
        }
      }
    }
  `;

  return {
    name: 'imdb-video-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/imdb-video', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        try {
          const parsedUrl = new URL(req.url || '', 'http://localhost');
          const imdbId = (parsedUrl.searchParams.get('imdbId') || '').trim();
          if (!/^tt\d{5,10}$/i.test(imdbId)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ url: null, error: 'Invalid imdbId' }));
            return;
          }

          const upstream = await fetch('https://graphql.imdb.com/', {
            method: 'POST',
            signal: AbortSignal.timeout(6500),
            headers: {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            },
            body: JSON.stringify({ query: QUERY, variables: { id: imdbId } }),
          });

          if (!upstream.ok) {
            res.end(JSON.stringify({ url: null }));
            return;
          }

          const json = (await upstream.json()) as {
            data?: {
              title?: {
                primaryVideos?: {
                  edges?: Array<{
                    node?: {
                      name?: { value?: string };
                      contentType?: { displayName?: { value?: string } };
                      runtime?: { value?: number };
                      playbackURLs?: Array<{ url?: string; videoMimeType?: string; videoDefinition?: string }>;
                    };
                  }>;
                };
              };
            };
          };

          const rank = (label = '') => {
            const l = label.toLowerCase();
            if (l.includes('clip')) return 0;
            if (l.includes('teaser')) return 1;
            if (l.includes('featurette')) return 2;
            if (l.includes('trailer')) return 3;
            return 4;
          };

          const nodes = (json.data?.title?.primaryVideos?.edges || [])
            .map((e) => e?.node)
            .filter((n): n is NonNullable<typeof n> => Boolean(n?.playbackURLs?.length))
            .sort((a, b) => rank(a.contentType?.displayName?.value) - rank(b.contentType?.displayName?.value));

          for (const node of nodes) {
            const mp4s = (node.playbackURLs || []).filter(
              (u) => u?.url && (u.videoMimeType?.toUpperCase() === 'MP4' || u.url.toLowerCase().includes('.mp4'))
            );
            const best =
              mp4s.find((u) => u.videoDefinition === 'DEF_720p') ||
              mp4s.find((u) => u.videoDefinition === 'DEF_1080p') ||
              mp4s.find((u) => u.videoDefinition === 'DEF_480p') ||
              mp4s[0];
            if (best?.url) {
              res.end(JSON.stringify({
                url: best.url,
                mimeType: 'video/mp4',
                definition: best.videoDefinition,
                title: node.name?.value,
                durationSec: node.runtime?.value,
              }));
              return;
            }
          }

          res.end(JSON.stringify({ url: null }));
        } catch {
          res.end(JSON.stringify({ url: null }));
        }
      });
    },
  };
}

// YTS mirrors — all DNS-verified working on this machine.
// Each gets its own proxy route so MovieProcess.tsx can try them in order
// without any direct browser calls (which all fail with CORS).
const ytsMirrors: Record<string, string> = {
  '/api/yts':  'https://yts.ag',
  '/api/yts2': 'https://yts.lt',
  '/api/yts3': 'https://yts.rs',
  '/api/yts4': 'https://yts.am',
  '/api/yts5': 'https://yts1.mx',
  '/api/yts6': 'https://yts-official.app',
  '/api/yts7': 'https://yts.ninjaproxy1.com',
  '/api/yts8': 'https://yts.proxyninja.org',
}

// Sort longest keys first and match with trailing '/' so '/api/yts' never
// hijacks '/api/yts2'..'8' and rewrites them to '/api/v22'..'v28'.
const ytsProxyEntries = Object.fromEntries(
  Object.entries(ytsMirrors)
    .sort(([a], [b]) => b.length - a.length)
    .map(([route, target]) => [
      `${route}/`,
      {
        target,
        changeOrigin: true,
        secure: true,
        rewrite: (p: string) => p.replace(new RegExp(`^${route}/`), '/api/v2/'),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': `${target}/`,
          'Origin': target,
        },
      },
    ])
)

export default defineConfig({
  plugins: [react(), imdbVideoDevPlugin(), mediaDevPlugin(), streamsDevPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/tmdb': {
        target: 'https://api.themoviedb.org/3',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/tmdb/, ''),
      },
      ...ytsProxyEntries,
      '/api/eztv': {
        target: 'https://eztvx.to/api',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/eztv/, ''),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Referer': 'https://eztvx.to/',
        },
      },
      '/api/kinocheck': {
        target: 'https://api.kinocheck.com',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/kinocheck/, ''),
        headers: {
          'Accept': 'application/json',
          ...(process.env.KINOCHECK_API_KEY
            ? { 'X-API-Key': process.env.KINOCHECK_API_KEY }
            : {}),
        },
      },
      '/api/imdb': {
        target: 'https://v2.sg.media-imdb.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/imdb/, ''),
      },
    },
    watch: {
      usePolling: true,
    },
    headers: {
      'Cross-Origin-Opener-Policy': 'unsafe-none',
      'Cross-Origin-Embedder-Policy': 'unsafe-none',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    }
  },
  base: '/',
  optimizeDeps: {
    exclude: ['firebase', '@firebase/auth']
  }
})
