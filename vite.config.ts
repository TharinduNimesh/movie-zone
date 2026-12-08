import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { Readable } from 'node:stream'

function buildHlsProxyUrl(
  targetUrl: string,
  referer?: string,
  origin?: string,
  extraHeaders?: Record<string, string>
): string {
  const qs = new URLSearchParams({ url: targetUrl });
  const merged: Record<string, string> = { ...(extraHeaders || {}) };
  if (referer && !merged.Referer && !merged.referer) merged.Referer = referer;
  if (origin && !merged.Origin && !merged.origin) merged.Origin = origin;
  if (Object.keys(merged).length > 0) {
    qs.set('h', Buffer.from(JSON.stringify(merged), 'utf8').toString('base64url'));
  }
  return `/api/hls-proxy?${qs.toString()}`;
}

function rewriteM3u8Playlist(
  body: string,
  baseUrl: string,
  extraHeaders?: Record<string, string>
): string {
  const resolveAndProxy = (raw: string) => {
    try {
      const resolved = new URL(raw.trim(), baseUrl).toString();
      return buildHlsProxyUrl(resolved, undefined, undefined, extraHeaders);
    } catch {
      return raw;
    }
  };

  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_, uri: string) => `URI="${resolveAndProxy(uri)}"`);
      }
      return resolveAndProxy(trimmed);
    })
    .join('\n');
}

async function isStreamReachable(
  targetUrl: string,
  extraHeaders?: Record<string, string>
): Promise<boolean> {
  try {
    const hdrs: Record<string, string> = { ...(extraHeaders || {}), Range: 'bytes=0-1' };
    const r = await fetch(targetUrl, {
      headers: hdrs,
      signal: AbortSignal.timeout(3500),
    });
    if (r.body) await r.body.cancel().catch(() => {});
    if (r.status === 200 || r.status === 206) return true;
    // Some CDNs require a browser User-Agent
    if (r.status === 403 && !hdrs['User-Agent'] && !hdrs['user-agent']) {
      const r2 = await fetch(targetUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: '*/*',
          ...hdrs,
        },
        signal: AbortSignal.timeout(3500),
      });
      if (r2.body) await r2.body.cancel().catch(() => {});
      return r2.status === 200 || r2.status === 206;
    }
    return false;
  } catch {
    return false;
  }
}

function hlsProxyDevPlugin(): Plugin {
  const DEFAULT_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
  const RETRY_DELAYS_MS = [350, 900];

  return {
    name: 'hls-proxy-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/hls-proxy', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');

        let clientAborted = false;
        let activeController: AbortController | null = null;
        res.on('close', () => {
          if (!res.writableEnded) {
            clientAborted = true;
            activeController?.abort();
          }
        });

        let targetUrl = '';
        try {
          const parsed = new URL(req.url || '', 'http://localhost');
          targetUrl = parsed.searchParams.get('url') || '';
          const referer = parsed.searchParams.get('referer') || '';
          const origin = parsed.searchParams.get('origin') || '';
          const rawH = parsed.searchParams.get('h') || '';

          if (!/^https?:\/\//i.test(targetUrl)) {
            res.statusCode = 400;
            res.end('Invalid url');
            return;
          }

          let extraHeaders: Record<string, string> = {};
          if (rawH) {
            try {
              const parsedH = JSON.parse(Buffer.from(rawH, 'base64url').toString('utf8'));
              if (parsedH && typeof parsedH === 'object') {
                extraHeaders = parsedH as Record<string, string>;
              }
            } catch {
              // Ignore malformed header payload
            }
          }
          if (referer && !extraHeaders.Referer && !extraHeaders.referer) {
            extraHeaders.Referer = referer;
          }
          if (origin && !extraHeaders.Origin && !extraHeaders.origin) {
            extraHeaders.Origin = origin;
          }

          const headers: Record<string, string> = { ...extraHeaders };
          if (req.headers.range) headers['Range'] = String(req.headers.range);

          let upstream: Response | null = null;
          let lastError: unknown;

          for (let attempt = 0; attempt < 3; attempt++) {
            if (clientAborted) return;

            const controller = new AbortController();
            activeController = controller;
            const connectTimer = setTimeout(() => controller.abort(), 20000);

            try {
              let resp = await fetch(targetUrl, {
                headers,
                signal: controller.signal,
              });
              // Some CDNs (e.g. bcdn.hakunaymatata.com) return 428 if User-Agent/Referer is sent;
              // others return 403 if User-Agent is missing. Retry once with the opposite header set.
              if (resp.status === 403 && !headers['User-Agent'] && !headers['user-agent']) {
                if (resp.body) await resp.body.cancel().catch(() => {});
                resp = await fetch(targetUrl, {
                  headers: {
                    'User-Agent': DEFAULT_UA,
                    Accept: '*/*',
                    ...headers,
                  },
                  signal: controller.signal,
                });
              } else if (resp.status === 428) {
                if (resp.body) await resp.body.cancel().catch(() => {});
                const minimalHeaders: Record<string, string> = {};
                if (headers['Range']) minimalHeaders['Range'] = headers['Range'];
                if (headers['Cookie']) minimalHeaders['Cookie'] = headers['Cookie'];
                resp = await fetch(targetUrl, {
                  headers: minimalHeaders,
                  signal: controller.signal,
                });
              }
              if (RETRYABLE_STATUSES.has(resp.status) && attempt < 2 && !clientAborted) {
                if (resp.body) await resp.body.cancel().catch(() => {});
                lastError = new Error(`HTTP ${resp.status}`);
              } else {
                upstream = resp;
                break;
              }
            } catch (err) {
              lastError = err;
              if (clientAborted) return;
            } finally {
              clearTimeout(connectTimer);
              if (activeController === controller) {
                activeController = null;
              }
            }

            if (attempt < 2) {
              await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
              if (clientAborted) return;
            }
          }

          if (clientAborted) return;

          if (!upstream) {
            const errObj = lastError as
              | { code?: string; cause?: { code?: string }; message?: string }
              | undefined;
            const detail =
              errObj?.cause?.code || errObj?.code || errObj?.message || 'unknown error';
            console.warn('[hls-proxy] upstream failed:', targetUrl, detail);
            if (!res.headersSent) {
              res.statusCode = 502;
              res.end('Proxy error');
            } else if (!res.destroyed) {
              res.destroy();
            }
            return;
          }

          if (!upstream.ok && upstream.status !== 206) {
            if (upstream.body) await upstream.body.cancel().catch(() => {});
            res.statusCode = upstream.status;
            res.end(`Upstream error ${upstream.status}`);
            return;
          }

          const contentType = upstream.headers.get('content-type') || '';
          const isPlaylist =
            /mpegurl/i.test(contentType) || /\.m3u8(\?|$)/i.test(targetUrl);

          if (isPlaylist) {
            const text = await upstream.text();
            if (clientAborted) return;
            const rewritten = text.trimStart().startsWith('#EXTM3U')
              ? rewriteM3u8Playlist(text, upstream.url || targetUrl, extraHeaders)
              : text;
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.end(rewritten);
            return;
          }

          const isSrt = /\.srt(\?|$)/i.test(targetUrl) || /subrip/i.test(contentType);
          if (isSrt) {
            const srtText = await upstream.text();
            if (clientAborted) return;
            const vttText =
              'WEBVTT\n\n' +
              srtText
                .replace(/^\uFEFF/, '')
                .replace(/\r\n/g, '\n')
                .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
            res.end(vttText);
            return;
          }

          res.statusCode = upstream.status;
          for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
            const v = upstream.headers.get(h);
            if (v) res.setHeader(h, v);
          }
          if (upstream.body) {
            const stream = Readable.fromWeb(
              upstream.body as unknown as import('stream/web').ReadableStream
            );
            stream.on('error', () => {
              if (!res.headersSent) {
                res.statusCode = 502;
                res.end('Proxy stream error');
              } else if (!res.destroyed) {
                res.destroy();
              }
            });
            res.on('error', () => {
              if (!stream.destroyed) stream.destroy();
            });
            res.on('close', () => {
              if (!res.writableEnded && !stream.destroyed) stream.destroy();
            });
            stream.pipe(res);
          } else {
            res.end();
          }
        } catch (err) {
          if (clientAborted) return;
          const errObj = err as
            | { code?: string; cause?: { code?: string }; message?: string }
            | undefined;
          const detail =
            errObj?.cause?.code || errObj?.code || errObj?.message || 'unknown error';
          console.warn('[hls-proxy] proxy error:', targetUrl || req.url, detail);
          if (!res.headersSent) {
            res.statusCode = 502;
            res.end('Proxy error');
          } else if (!res.destroyed) {
            res.destroy();
          }
        }
      });
    },
  };
}

function mediaDevPlugin(): Plugin {
  const extractedCache = new Map<
    string,
    {
      sources: Array<{ id: string; label: string; url: string; format: 'hls' | 'mp4'; quality: string }>;
      subtitles: Array<{ lang: string; label: string; url: string }>;
      expiresAt: number;
    }
  >();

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
          const title = (parsed.searchParams.get('title') || '').trim();
          const year = (parsed.searchParams.get('year') || '').trim();
          const sources: Array<{
            id: string;
            provider?: string;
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

          // Fallback: extract direct streams (.m3u8 / .mp4) + subtitles
          if (sources.length === 0) {
            const cacheKey = `${type}:${mediaId}:${season ?? 0}:${episode ?? 0}`;
            const cached = extractedCache.get(cacheKey);
            if (cached && cached.expiresAt > Date.now()) {
              res.end(JSON.stringify({ sources: cached.sources, subtitles: cached.subtitles }));
              return;
            }

            // Run both Direct 1 (fast pure-fetch HLS Auto) and Direct 2 (Playwright selectable qualities) in parallel
            const pstreamModulePath = './providers/pstream.js';
            const embedModulePath = './providers/embedExtractor.js';
            const pstreamTask = title
              ? (async () => {
                  try {
                    const { extractPStream } = (await import(/* @vite-ignore */ pstreamModulePath)) as {
                      extractPStream: (args: {
                        tmdbId: string;
                        title: string;
                        releaseYear?: string | number;
                        type: 'movie' | 'tv';
                        season?: number;
                        episode?: number;
                      }) => Promise<{
                        sourceId: string;
                        sources: Array<{
                          url: string;
                          type: 'hls' | 'mp4';
                          quality: string;
                          provider: string;
                          headers?: Record<string, string>;
                        }>;
                        subtitles: Array<{ url: string; lang: string; label: string }>;
                      } | null>;
                    };

                    return await extractPStream({
                      tmdbId: mediaId,
                      title,
                      releaseYear: year || undefined,
                      type,
                      season: season ? Number(season) : 1,
                      episode: episode ? Number(episode) : 1,
                    });
                  } catch {
                    return null;
                  }
                })()
              : Promise.resolve(null);

            const embedTask = (async () => {
              const embedUrl =
                type === 'tv' && season && episode
                  ? `https://vidlink.pro/tv/${mediaId}/${season}/${episode}`
                  : `https://vidlink.pro/movie/${mediaId}`;
              try {
                const { extractM3u8FromEmbed } = (await import(
                  /* @vite-ignore */ embedModulePath
                )) as {
                  extractM3u8FromEmbed: (embedUrl: string) => Promise<{
                    url: string;
                    type?: 'hls' | 'mp4';
                    quality?: string;
                    referer: string;
                    origin: string;
                    headers?: Record<string, string>;
                    sources?: Array<{
                      url: string;
                      type?: 'hls' | 'mp4';
                      quality?: string;
                      referer?: string;
                      origin?: string;
                      headers?: Record<string, string>;
                    }>;
                    subtitles: Array<{ url: string; label?: string; lang?: string }>;
                  } | null>;
                };
                return await extractM3u8FromEmbed(embedUrl);
              } catch {
                return null;
              }
            })();

            const [pstreamRes, embedRes] = await Promise.all([pstreamTask, embedTask]);
            const seenSubs = new Set<string>();

            if (pstreamRes?.sources?.length) {
              pstreamRes.sources.forEach((item, idx) => {
                sources.push({
                  id: `pstream-${pstreamRes.sourceId}-${idx + 1}`,
                  provider: 'direct-1',
                  label: `Direct 1 (${item.quality})`,
                  url: buildHlsProxyUrl(item.url, undefined, undefined, item.headers),
                  format: item.type,
                  quality: item.quality,
                });
              });
              pstreamRes.subtitles.forEach((sub) => {
                if (!sub.url || seenSubs.has(sub.label)) return;
                seenSubs.add(sub.label);
                subtitles.push({
                  lang: sub.lang,
                  label: sub.label,
                  url: buildHlsProxyUrl(sub.url),
                });
              });
            }

            if (embedRes?.url) {
              const extractedList =
                Array.isArray(embedRes.sources) && embedRes.sources.length > 0
                  ? embedRes.sources
                  : [embedRes];

              // Verify primary embed stream is actually reachable (filters dead 403/428 CDNs like bcdn4)
              const primaryItem = extractedList[0];
              const primaryHeaders: Record<string, string> = {
                ...(primaryItem.headers || {}),
              };
              if (primaryItem.referer && !primaryHeaders.Referer && !primaryHeaders.referer) {
                primaryHeaders.Referer = primaryItem.referer;
              }
              if (primaryItem.origin && !primaryHeaders.Origin && !primaryHeaders.origin) {
                primaryHeaders.Origin = primaryItem.origin;
              }
              const primaryOk = await isStreamReachable(primaryItem.url, primaryHeaders);

              if (primaryOk) {
                extractedList.forEach((item, idx) => {
                  const format: 'hls' | 'mp4' =
                    item.type === 'mp4' || /\.mp4(\?|$)/i.test(item.url) ? 'mp4' : 'hls';
                  const quality = item.quality || 'Auto';
                  sources.push({
                    id: `embed-vidlink-${idx + 1}`,
                    provider: 'direct-2',
                    label: `Direct 2 (${quality})`,
                    url: buildHlsProxyUrl(item.url, item.referer, item.origin, item.headers),
                    format,
                    quality,
                  });
                });

                embedRes.subtitles.forEach((sub, idx) => {
                  const lbl = sub.label || `Subtitle ${idx + 1}`;
                  if (!sub.url || seenSubs.has(lbl)) return;
                  seenSubs.add(lbl);
                  subtitles.push({
                    lang: sub.lang || `sub-${idx + 1}`,
                    label: lbl,
                    url: buildHlsProxyUrl(sub.url, embedRes.referer, embedRes.origin),
                  });
                });
              }
            }

            if (sources.length === 0 && title) {
              try {
                const consumetModulePath = './providers/consumet.js';
                const {
                  getFlixHQMovieStream,
                  getFlixHQTvStream,
                  getAnimeEpisodeStream,
                } = (await import(/* @vite-ignore */ consumetModulePath)) as {
                  getFlixHQMovieStream: (movieTitle: string) => Promise<{
                    headers?: Record<string, string>;
                    sources?: Array<{ url?: string; isM3U8?: boolean; quality?: string }>;
                    subtitles?: Array<{ url?: string; lang?: string }>;
                  } | null>;
                  getFlixHQTvStream: (
                    tvTitle: string,
                    season?: number,
                    episode?: number
                  ) => Promise<{
                    headers?: Record<string, string>;
                    sources?: Array<{ url?: string; isM3U8?: boolean; quality?: string }>;
                    subtitles?: Array<{ url?: string; lang?: string }>;
                  } | null>;
                  getAnimeEpisodeStream: (
                    animeTitle: string,
                    episodeNumber?: number
                  ) => Promise<{
                    headers?: Record<string, string>;
                    sources?: Array<{ url?: string; isM3U8?: boolean; quality?: string }>;
                    subtitles?: Array<{ url?: string; lang?: string }>;
                  } | null>;
                };

                let consumetRes: {
                  headers?: Record<string, string>;
                  sources?: Array<{ url?: string; isM3U8?: boolean; quality?: string }>;
                  subtitles?: Array<{ url?: string; lang?: string }>;
                } | null = null;
                let providerLabel = 'FlixHQ';

                if (type === 'tv') {
                  consumetRes = await getFlixHQTvStream(
                    title,
                    Number(season || 1),
                    Number(episode || 1)
                  ).catch(() => null);
                  if (!consumetRes?.sources?.length) {
                    providerLabel = 'HiAnime';
                    consumetRes = await getAnimeEpisodeStream(
                      title,
                      Number(episode || 1)
                    ).catch(() => null);
                  }
                } else {
                  consumetRes = await getFlixHQMovieStream(title).catch(() => null);
                }

                if (consumetRes?.sources?.length) {
                  const hdrs = consumetRes.headers || {};
                  consumetRes.sources.forEach((s, idx) => {
                    if (!s?.url) return;
                    const format: 'hls' | 'mp4' =
                      s.isM3U8 || /\.m3u8(\?|$)/i.test(s.url) ? 'hls' : 'mp4';
                    const quality = s.quality || 'Auto';
                    sources.push({
                      id: `consumet-${idx + 1}`,
                      label: `${providerLabel} ${quality} (${format.toUpperCase()})`,
                      url: buildHlsProxyUrl(s.url, undefined, undefined, hdrs),
                      format,
                      quality,
                    });
                  });

                  const seenSubs = new Set<string>(subtitles.map((s) => s.url));
                  (consumetRes.subtitles || []).forEach((sub, idx) => {
                    if (!sub?.url || seenSubs.has(sub.url)) return;
                    seenSubs.add(sub.url);
                    const langLabel = sub.lang || `Subtitle ${idx + 1}`;
                    subtitles.push({
                      lang: langLabel.slice(0, 12),
                      label: langLabel,
                      url: buildHlsProxyUrl(sub.url, undefined, undefined, hdrs),
                    });
                  });
                }
              } catch {
                // Consumet fallback failed; continue gracefully
              }
            }

            if (sources.length > 0) {
              if (extractedCache.size >= 30) {
                const oldest = extractedCache.keys().next().value;
                if (oldest !== undefined) extractedCache.delete(oldest);
              }
              extractedCache.set(cacheKey, {
                sources: [...sources],
                subtitles: [...subtitles],
                expiresAt: Date.now() + 5 * 60 * 1000,
              });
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

function magnetsDevPlugin(): Plugin {
  return {
    name: 'magnets-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/magnets', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Access-Control-Allow-Origin', '*');
        try {
          const parsed = new URL(req.url || '', 'http://localhost');
          const imdbId = (parsed.searchParams.get('imdbId') || '').trim();
          const type = parsed.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
          const season = parseInt(parsed.searchParams.get('season') || '1', 10) || 1;
          const episode = parseInt(parsed.searchParams.get('episode') || '1', 10) || 1;

          if (!/^tt\d{5,10}$/i.test(imdbId)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ magnets: [], error: 'Valid imdbId (tt...) is required' }));
            return;
          }

          const magnetsModulePath = './providers/magnets.js';
          const { getTorrentioMagnets, getEztvMagnets } = (await import(
            /* @vite-ignore */ magnetsModulePath
          )) as {
            getTorrentioMagnets: (args: {
              imdbId: string;
              type: 'movie' | 'tv';
              season?: number;
              episode?: number;
            }) => Promise<Array<Record<string, unknown>>>;
            getEztvMagnets: (
              imdbId: string,
              season: number,
              episode: number
            ) => Promise<Array<Record<string, unknown>>>;
          };

          let magnets = await getTorrentioMagnets({ imdbId, type, season, episode }).catch(
            () => []
          );
          if (magnets.length === 0 && type === 'tv') {
            magnets = await getEztvMagnets(imdbId, season, episode).catch(() => []);
          }

          res.end(JSON.stringify({ magnets }));
        } catch {
          res.end(JSON.stringify({ magnets: [] }));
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

function translateSubDevPlugin(): Plugin {
  const buildSystemInstruction = (targetLang: string, targetLangName?: string) => {
    const langLabel = targetLangName ? `${targetLangName} (${targetLang})` : targetLang;
    const sinhalaRule =
      targetLang.toLowerCase() === 'si'
        ? `
- Because the target is Sinhala (si), you MUST write natural everyday spoken Sri Lankan Sinhala (කථන සිංහල) used in real conversation and modern movie subtitles — NEVER stiff/textbook written Sinhala.
  - Prefer natural spoken forms like: ඔයා / මේක / ඒක / කරන්න බෑ / කරන්නේ නෑ / කොහොමද? / මොකක්ද? / මොකද වුණේ? / දන්නවා / දන්නේ නෑ / ඉන්නවා / ගියා / ආවා.
  - Use natural "ඔයා / ඔයාට" for everyday conversation, and only use harsh/casual "උඹ / තමුසේ" when the character's tone is genuinely angry or rough.
  - Avoid formal literary/bookish forms like: ඔබ / කළ නොහැක / නොමැත / කෙසේද? / කුමක්ද? / සිදු වූයේද? / සිටියි / පැවසීය / ගියේය.`
        : '';

    return `You are an expert movie and TV subtitle localizer translating sequential dialogue cues into ${langLabel}.

Rules:
- Read all lines together as one continuous scene so you understand speaker tone, gender/relationship context, and sentences split across adjacent cues.
- Return a JSON object with a "translations" array of strings whose length and index order MUST match the input array 1-to-1 (never merge, drop, or reorder indices).
- If one sentence spans 2 or 3 consecutive cues, translate the full sentence mentally for natural word order, then split the translated wording cleanly across those exact cue positions so each cue aligns with its timing.
- Use natural, conversational everyday spoken dialogue — never stiff, literal, or textbook phrasing. Translate idioms, slang, and exclamations by meaning and emotion.
- Keep cues concise and easy to read on screen, and preserve leading "- " speaker dashes for two-speaker dialogue cues.
- Preserve short sound tags like [sighs] or ♪ if present by adapting or keeping them brief.${sinhalaRule}`;
  };

  return {
    name: 'translate-sub-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/translate-sub', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ available: false, reason: 'method_not_allowed' }));
          return;
        }

        try {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > 512 * 1024) {
              res.statusCode = 413;
              res.end(JSON.stringify({ available: false, reason: 'payload_too_large' }));
              return;
            }
            chunks.push(buf);
          }

          let payload: { lines?: unknown; targetLang?: unknown; targetLangName?: unknown };
          try {
            payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
              lines?: unknown;
              targetLang?: unknown;
              targetLangName?: unknown;
            };
          } catch {
            res.statusCode = 400;
            res.end(JSON.stringify({ available: false, reason: 'invalid_json' }));
            return;
          }

          const rawLines = payload?.lines;
          const targetLang =
            typeof payload?.targetLang === 'string' ? payload.targetLang.trim() : '';
          const targetLangName =
            typeof payload?.targetLangName === 'string'
              ? payload.targetLangName.trim()
              : undefined;

          if (
            !Array.isArray(rawLines) ||
            rawLines.length === 0 ||
            rawLines.length > 60 ||
            !targetLang
          ) {
            res.statusCode = 400;
            res.end(JSON.stringify({ available: false, reason: 'invalid_request' }));
            return;
          }

          const lines = rawLines.map((item) =>
            typeof item === 'string' ? item : String(item ?? '')
          );
          const envVars = loadEnv('development', process.cwd(), '');
          const apiKey = (
            process.env.GEMINI_API_KEY ||
            process.env.GOOGLE_AI_API_KEY ||
            envVars.GEMINI_API_KEY ||
            envVars.GOOGLE_AI_API_KEY ||
            ''
          ).trim();

          if (!apiKey) {
            res.end(JSON.stringify({ available: false, reason: 'no_key' }));
            return;
          }

          const configuredModel = (
            process.env.GEMINI_MODEL ||
            envVars.GEMINI_MODEL ||
            ''
          ).trim();
          const candidateModels = Array.from(
            new Set(
              (configuredModel
                ? [
                    configuredModel,
                    'gemini-flash-lite-latest',
                    'gemini-3.5-flash-lite',
                    'gemini-flash-latest',
                  ]
                : [
                    'gemini-flash-lite-latest',
                    'gemini-3.5-flash-lite',
                    'gemini-flash-latest',
                  ]
              ).filter(Boolean)
            )
          );

          const requestBody = JSON.stringify({
            systemInstruction: {
              parts: [{ text: buildSystemInstruction(targetLang, targetLangName) }],
            },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: JSON.stringify({
                      targetLang,
                      count: lines.length,
                      lines,
                    }),
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.35,
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  translations: {
                    type: 'ARRAY',
                    items: { type: 'STRING' },
                  },
                },
                required: ['translations'],
              },
            },
          });

          let clientAborted = false;
          let activeController: AbortController | null = null;
          req.on('close', () => {
            if (!res.writableEnded) {
              clientAborted = true;
              activeController?.abort();
            }
          });

          for (const model of candidateModels) {
            if (clientAborted) return;

            const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
              model
            )}:generateContent?key=${encodeURIComponent(apiKey)}`;

            const controller = new AbortController();
            activeController = controller;
            const timer = setTimeout(() => controller.abort(), 20000);

            try {
              const upstream = await fetch(endpoint, {
                method: 'POST',
                signal: controller.signal,
                headers: { 'Content-Type': 'application/json' },
                body: requestBody,
              });

              if (!upstream.ok) {
                const errSnippet = (await upstream.text().catch(() => '')).slice(0, 180);
                console.warn(
                  '[translate-sub] Gemini upstream HTTP',
                  model,
                  upstream.status,
                  errSnippet
                );
                if (
                  upstream.status === 404 ||
                  upstream.status === 503 ||
                  upstream.status === 429
                ) {
                  continue;
                }
                res.end(JSON.stringify({ available: false, reason: 'upstream_error' }));
                return;
              }

              const data = (await upstream.json()) as {
                candidates?: Array<{
                  content?: { parts?: Array<{ text?: string }> };
                }>;
              };
              const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
              if (!rawText) {
                continue;
              }

              const parsed = JSON.parse(rawText) as { translations?: unknown };
              if (
                !Array.isArray(parsed.translations) ||
                parsed.translations.length !== lines.length
              ) {
                continue;
              }

              res.end(
                JSON.stringify({
                  available: true,
                  engine: 'gemini',
                  model,
                  translations: parsed.translations.map((t, idx) => {
                    const s = typeof t === 'string' ? t.trim() : '';
                    return s || lines[idx];
                  }),
                })
              );
              return;
            } catch (err) {
              if (clientAborted) return;
              const msg = err instanceof Error ? err.message : 'unknown';
              console.warn('[translate-sub] Gemini request failed', model, msg);
              continue;
            } finally {
              clearTimeout(timer);
              if (activeController === controller) {
                activeController = null;
              }
            }
          }

          if (!clientAborted && !res.headersSent) {
            res.end(JSON.stringify({ available: false, reason: 'upstream_error' }));
          }
        } catch {
          if (!res.headersSent) {
            res.end(JSON.stringify({ available: false, reason: 'upstream_error' }));
          }
        }
      });
    },
  };
}

function torrentFileDevPlugin(): Plugin {
  const sanitizeFileName = (raw: string) => {
    const cleaned = raw
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\s+/g, '.')
      .replace(/\.+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 120);
    return cleaned || 'movie';
  };

  const buildCandidateUrls = (rawUrl: string, rawHash: string) => {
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
  };

  return {
    name: 'torrent-file-dev-middleware',
    configureServer(server) {
      server.middlewares.use('/api/torrent-file', async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }

        const parsed = new URL(req.url || '', 'http://localhost');
        const rawUrl = (parsed.searchParams.get('url') || '').trim();
        const rawHash = (parsed.searchParams.get('hash') || '').trim();
        const rawName = (parsed.searchParams.get('name') || 'movie').trim();
        const candidates = buildCandidateUrls(rawUrl, rawHash);

        if (candidates.length === 0) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Missing valid torrent url or hash' }));
          return;
        }

        for (const target of candidates) {
          try {
            const upstream = await fetch(target, {
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                Accept: 'application/x-bittorrent, application/octet-stream, */*',
              },
              signal: AbortSignal.timeout(8000),
            });
            if (!upstream.ok) continue;

            const buf = Buffer.from(await upstream.arrayBuffer());
            if (buf.length < 100 || buf[0] !== 0x64) continue;

            const fileName = `${sanitizeFileName(rawName)}.torrent`;
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/x-bittorrent');
            res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
            res.end(buf);
            return;
          } catch {
            // Try next mirror
          }
        }

        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Torrent file not cached on mirrors' }));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), imdbVideoDevPlugin(), hlsProxyDevPlugin(), mediaDevPlugin(), magnetsDevPlugin(), streamsDevPlugin(), translateSubDevPlugin(), torrentFileDevPlugin()],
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
