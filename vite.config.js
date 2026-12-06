var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __generator = (this && this.__generator) || function (thisArg, body) {
    var _ = { label: 0, sent: function() { if (t[0] & 1) throw t[1]; return t[1]; }, trys: [], ops: [] }, f, y, t, g = Object.create((typeof Iterator === "function" ? Iterator : Object).prototype);
    return g.next = verb(0), g["throw"] = verb(1), g["return"] = verb(2), typeof Symbol === "function" && (g[Symbol.iterator] = function() { return this; }), g;
    function verb(n) { return function (v) { return step([n, v]); }; }
    function step(op) {
        if (f) throw new TypeError("Generator is already executing.");
        while (g && (g = 0, op[0] && (_ = 0)), _) try {
            if (f = 1, y && (t = op[0] & 2 ? y["return"] : op[0] ? y["throw"] || ((t = y["return"]) && t.call(y), 0) : y.next) && !(t = t.call(y, op[1])).done) return t;
            if (y = 0, t) op = [op[0] & 2, t.value];
            switch (op[0]) {
                case 0: case 1: t = op; break;
                case 4: _.label++; return { value: op[1], done: false };
                case 5: _.label++; y = op[1]; op = [0]; continue;
                case 7: op = _.ops.pop(); _.trys.pop(); continue;
                default:
                    if (!(t = _.trys, t = t.length > 0 && t[t.length - 1]) && (op[0] === 6 || op[0] === 2)) { _ = 0; continue; }
                    if (op[0] === 3 && (!t || (op[1] > t[0] && op[1] < t[3]))) { _.label = op[1]; break; }
                    if (op[0] === 6 && _.label < t[1]) { _.label = t[1]; t = op; break; }
                    if (t && _.label < t[2]) { _.label = t[2]; _.ops.push(op); break; }
                    if (t[2]) _.ops.pop();
                    _.trys.pop(); continue;
            }
            op = body.call(thisArg, _);
        } catch (e) { op = [6, e]; y = 0; } finally { f = t = 0; }
        if (op[0] & 5) throw op[1]; return { value: op[0] ? op[1] : void 0, done: true };
    }
};
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
function mediaDevPlugin() {
    return {
        name: 'media-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/media', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var parsed, segments, type_1, mediaId_1, season_1, episode_1, sources, subtitles, r2Base, rel, hlsUrl, head, _a, apiUrls, apiKey_1, settled, _i, settled_1, r, _b, _c, s, _d, _e, sub, _f;
                var _this = this;
                return __generator(this, function (_g) {
                    switch (_g.label) {
                        case 0:
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            _g.label = 1;
                        case 1:
                            _g.trys.push([1, 8, , 9]);
                            parsed = new URL(req.url || '', 'http://localhost');
                            segments = parsed.pathname.split('/').filter(Boolean);
                            type_1 = segments[0];
                            mediaId_1 = segments[1] || '';
                            if ((type_1 !== 'movie' && type_1 !== 'tv') || !/^\d+$/.test(mediaId_1)) {
                                res.statusCode = 400;
                                res.end(JSON.stringify({ sources: [], subtitles: [], error: 'Invalid media route' }));
                                return [2 /*return*/];
                            }
                            season_1 = parsed.searchParams.get('season');
                            episode_1 = parsed.searchParams.get('episode');
                            sources = [];
                            subtitles = [];
                            r2Base = (process.env.MEDIA_R2_BASE_URL || '').replace(/\/+$/, '');
                            if (!r2Base) return [3 /*break*/, 5];
                            rel = type_1 === 'tv' && season_1 && episode_1
                                ? "tv/".concat(mediaId_1, "/s").concat(season_1, "e").concat(episode_1)
                                : "movie/".concat(mediaId_1);
                            hlsUrl = "".concat(r2Base, "/").concat(rel, "/master.m3u8");
                            _g.label = 2;
                        case 2:
                            _g.trys.push([2, 4, , 5]);
                            return [4 /*yield*/, fetch(hlsUrl, { method: 'HEAD', signal: AbortSignal.timeout(4000) })];
                        case 3:
                            head = _g.sent();
                            if (head.ok) {
                                sources.push({
                                    id: 'r2-primary-hls',
                                    label: 'Primary CDN (HLS)',
                                    url: hlsUrl,
                                    format: 'hls',
                                    quality: '1080p',
                                });
                            }
                            return [3 /*break*/, 5];
                        case 4:
                            _a = _g.sent();
                            return [3 /*break*/, 5];
                        case 5:
                            apiUrls = (process.env.MEDIA_API_URLS || process.env.STREAM_API_URLS || '')
                                .split(',')
                                .map(function (u) { return u.trim(); })
                                .filter(function (u) { return u.startsWith('https://') || u.startsWith('http://'); });
                            apiKey_1 = process.env.MEDIA_API_KEY || process.env.STREAM_API_KEY;
                            if (!(apiUrls.length > 0)) return [3 /*break*/, 7];
                            return [4 /*yield*/, Promise.allSettled(apiUrls.map(function (baseUrl) { return __awaiter(_this, void 0, void 0, function () {
                                    var target, upstream;
                                    return __generator(this, function (_a) {
                                        switch (_a.label) {
                                            case 0:
                                                target = new URL(baseUrl);
                                                target.searchParams.set('mediaId', mediaId_1);
                                                target.searchParams.set('tmdbId', mediaId_1);
                                                target.searchParams.set('type', type_1);
                                                if (type_1 === 'tv' && season_1)
                                                    target.searchParams.set('season', season_1);
                                                if (type_1 === 'tv' && episode_1)
                                                    target.searchParams.set('episode', episode_1);
                                                return [4 /*yield*/, fetch(target.toString(), {
                                                        signal: AbortSignal.timeout(5000),
                                                        headers: __assign({ Accept: 'application/json' }, (apiKey_1 ? { 'X-API-Key': apiKey_1 } : {})),
                                                    })];
                                            case 1:
                                                upstream = _a.sent();
                                                if (!upstream.ok)
                                                    return [2 /*return*/, { sources: [], subtitles: [] }];
                                                return [4 /*yield*/, upstream.json()];
                                            case 2: return [2 /*return*/, (_a.sent())];
                                        }
                                    });
                                }); }))];
                        case 6:
                            settled = _g.sent();
                            for (_i = 0, settled_1 = settled; _i < settled_1.length; _i++) {
                                r = settled_1[_i];
                                if (r.status !== 'fulfilled')
                                    continue;
                                for (_b = 0, _c = r.value.sources || []; _b < _c.length; _b++) {
                                    s = _c[_b];
                                    if (!s.url)
                                        continue;
                                    sources.push({
                                        id: s.id || "cdn-".concat(sources.length + 1),
                                        label: s.label || "CDN (".concat(s.quality || 'Auto', ")"),
                                        url: s.url,
                                        format: s.format === 'mp4' || s.type === 'mp4' || /\.mp4(\?.*)?$/i.test(s.url) ? 'mp4' : 'hls',
                                        quality: s.quality || 'Auto',
                                    });
                                }
                                for (_d = 0, _e = r.value.subtitles || []; _d < _e.length; _d++) {
                                    sub = _e[_d];
                                    if (!sub.url)
                                        continue;
                                    subtitles.push({
                                        lang: sub.lang || 'en',
                                        label: sub.label || sub.lang || 'English',
                                        url: sub.url,
                                    });
                                }
                            }
                            _g.label = 7;
                        case 7:
                            res.end(JSON.stringify({ sources: sources, subtitles: subtitles }));
                            return [3 /*break*/, 9];
                        case 8:
                            _f = _g.sent();
                            res.end(JSON.stringify({ sources: [], subtitles: [] }));
                            return [3 /*break*/, 9];
                        case 9: return [2 /*return*/];
                    }
                });
            }); });
        },
    };
}
function streamsDevPlugin() {
    return {
        name: 'streams-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/streams', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var parsed_1, tmdbId, configuredUrls, apiKey_2, settled, sources, subtitles, _i, settled_2, r, _a;
                var _this = this;
                return __generator(this, function (_b) {
                    switch (_b.label) {
                        case 0:
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            _b.label = 1;
                        case 1:
                            _b.trys.push([1, 3, , 4]);
                            parsed_1 = new URL(req.url || '', 'http://localhost');
                            tmdbId = (parsed_1.searchParams.get('tmdbId') || '').trim();
                            if (!/^\d+$/.test(tmdbId)) {
                                res.statusCode = 400;
                                res.end(JSON.stringify({ sources: [], subtitles: [], error: 'Invalid tmdbId' }));
                                return [2 /*return*/];
                            }
                            configuredUrls = (process.env.STREAM_API_URLS || '')
                                .split(',')
                                .map(function (u) { return u.trim(); })
                                .filter(function (u) { return u.startsWith('https://') || u.startsWith('http://'); });
                            if (configuredUrls.length === 0) {
                                res.end(JSON.stringify({ sources: [], subtitles: [] }));
                                return [2 /*return*/];
                            }
                            apiKey_2 = process.env.STREAM_API_KEY;
                            return [4 /*yield*/, Promise.allSettled(configuredUrls.map(function (baseUrl, idx) { return __awaiter(_this, void 0, void 0, function () {
                                    var target, upstream, json, provider;
                                    return __generator(this, function (_a) {
                                        switch (_a.label) {
                                            case 0:
                                                target = new URL(baseUrl);
                                                parsed_1.searchParams.forEach(function (v, k) { return target.searchParams.set(k, v); });
                                                return [4 /*yield*/, fetch(target.toString(), {
                                                        signal: AbortSignal.timeout(5000),
                                                        headers: __assign({ Accept: 'application/json' }, (apiKey_2 ? { 'X-API-Key': apiKey_2 } : {})),
                                                    })];
                                            case 1:
                                                upstream = _a.sent();
                                                if (!upstream.ok)
                                                    return [2 /*return*/, { sources: [], subtitles: [] }];
                                                return [4 /*yield*/, upstream.json()];
                                            case 2:
                                                json = (_a.sent());
                                                provider = target.hostname.replace(/^www\./, '');
                                                return [2 /*return*/, {
                                                        sources: (json.sources || [])
                                                            .filter(function (s) { return typeof (s.url || s.file) === 'string'; })
                                                            .map(function (s, i) {
                                                            var url = String(s.url || s.file);
                                                            var quality = String(s.quality || 'Auto');
                                                            return __assign({ id: String(s.id || "source-".concat(idx + 1, "-").concat(i + 1)), provider: String(s.provider || provider), label: String(s.label || s.name || "".concat(provider, " ").concat(quality)), url: url, type: s.type === 'mp4' || /\.mp4(\?.*)?$/i.test(url) ? 'mp4' : 'hls', quality: quality }, (s.headers ? { headers: s.headers } : {}));
                                                        }),
                                                        subtitles: (json.subtitles || [])
                                                            .filter(function (t) { return typeof (t.url || t.file) === 'string'; })
                                                            .map(function (t) { return ({
                                                            lang: String(t.lang || t.language || 'en').slice(0, 8),
                                                            label: String(t.label || t.lang || 'English'),
                                                            url: String(t.url || t.file),
                                                        }); }),
                                                    }];
                                        }
                                    });
                                }); }))];
                        case 2:
                            settled = _b.sent();
                            sources = [];
                            subtitles = [];
                            for (_i = 0, settled_2 = settled; _i < settled_2.length; _i++) {
                                r = settled_2[_i];
                                if (r.status !== 'fulfilled')
                                    continue;
                                sources.push.apply(sources, r.value.sources);
                                subtitles.push.apply(subtitles, r.value.subtitles);
                            }
                            res.end(JSON.stringify({ sources: sources, subtitles: subtitles }));
                            return [3 /*break*/, 4];
                        case 3:
                            _a = _b.sent();
                            res.end(JSON.stringify({ sources: [], subtitles: [] }));
                            return [3 /*break*/, 4];
                        case 4: return [2 /*return*/];
                    }
                });
            }); });
        },
    };
}
function imdbVideoDevPlugin() {
    var QUERY = "\n    query TitleVideos($id: ID!) {\n      title(id: $id) {\n        primaryVideos(first: 8) {\n          edges {\n            node {\n              name { value }\n              contentType { displayName { value } }\n              runtime { value }\n              playbackURLs { url videoMimeType videoDefinition }\n            }\n          }\n        }\n      }\n    }\n  ";
    return {
        name: 'imdb-video-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/imdb-video', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var parsedUrl, imdbId, upstream, json, rank_1, nodes, _i, nodes_1, node, mp4s, best, _a;
                var _b, _c, _d, _e, _f;
                return __generator(this, function (_g) {
                    switch (_g.label) {
                        case 0:
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            _g.label = 1;
                        case 1:
                            _g.trys.push([1, 4, , 5]);
                            parsedUrl = new URL(req.url || '', 'http://localhost');
                            imdbId = (parsedUrl.searchParams.get('imdbId') || '').trim();
                            if (!/^tt\d{5,10}$/i.test(imdbId)) {
                                res.statusCode = 400;
                                res.end(JSON.stringify({ url: null, error: 'Invalid imdbId' }));
                                return [2 /*return*/];
                            }
                            return [4 /*yield*/, fetch('https://graphql.imdb.com/', {
                                    method: 'POST',
                                    signal: AbortSignal.timeout(6500),
                                    headers: {
                                        'Content-Type': 'application/json',
                                        'Accept': 'application/json',
                                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                                    },
                                    body: JSON.stringify({ query: QUERY, variables: { id: imdbId } }),
                                })];
                        case 2:
                            upstream = _g.sent();
                            if (!upstream.ok) {
                                res.end(JSON.stringify({ url: null }));
                                return [2 /*return*/];
                            }
                            return [4 /*yield*/, upstream.json()];
                        case 3:
                            json = (_g.sent());
                            rank_1 = function (label) {
                                if (label === void 0) { label = ''; }
                                var l = label.toLowerCase();
                                if (l.includes('clip'))
                                    return 0;
                                if (l.includes('teaser'))
                                    return 1;
                                if (l.includes('featurette'))
                                    return 2;
                                if (l.includes('trailer'))
                                    return 3;
                                return 4;
                            };
                            nodes = (((_d = (_c = (_b = json.data) === null || _b === void 0 ? void 0 : _b.title) === null || _c === void 0 ? void 0 : _c.primaryVideos) === null || _d === void 0 ? void 0 : _d.edges) || [])
                                .map(function (e) { return e === null || e === void 0 ? void 0 : e.node; })
                                .filter(function (n) { var _a; return Boolean((_a = n === null || n === void 0 ? void 0 : n.playbackURLs) === null || _a === void 0 ? void 0 : _a.length); })
                                .sort(function (a, b) { var _a, _b, _c, _d; return rank_1((_b = (_a = a.contentType) === null || _a === void 0 ? void 0 : _a.displayName) === null || _b === void 0 ? void 0 : _b.value) - rank_1((_d = (_c = b.contentType) === null || _c === void 0 ? void 0 : _c.displayName) === null || _d === void 0 ? void 0 : _d.value); });
                            for (_i = 0, nodes_1 = nodes; _i < nodes_1.length; _i++) {
                                node = nodes_1[_i];
                                mp4s = (node.playbackURLs || []).filter(function (u) { var _a; return (u === null || u === void 0 ? void 0 : u.url) && (((_a = u.videoMimeType) === null || _a === void 0 ? void 0 : _a.toUpperCase()) === 'MP4' || u.url.toLowerCase().includes('.mp4')); });
                                best = mp4s.find(function (u) { return u.videoDefinition === 'DEF_720p'; }) ||
                                    mp4s.find(function (u) { return u.videoDefinition === 'DEF_1080p'; }) ||
                                    mp4s.find(function (u) { return u.videoDefinition === 'DEF_480p'; }) ||
                                    mp4s[0];
                                if (best === null || best === void 0 ? void 0 : best.url) {
                                    res.end(JSON.stringify({
                                        url: best.url,
                                        mimeType: 'video/mp4',
                                        definition: best.videoDefinition,
                                        title: (_e = node.name) === null || _e === void 0 ? void 0 : _e.value,
                                        durationSec: (_f = node.runtime) === null || _f === void 0 ? void 0 : _f.value,
                                    }));
                                    return [2 /*return*/];
                                }
                            }
                            res.end(JSON.stringify({ url: null }));
                            return [3 /*break*/, 5];
                        case 4:
                            _a = _g.sent();
                            res.end(JSON.stringify({ url: null }));
                            return [3 /*break*/, 5];
                        case 5: return [2 /*return*/];
                    }
                });
            }); });
        },
    };
}
// YTS mirrors — all DNS-verified working on this machine.
// Each gets its own proxy route so MovieProcess.tsx can try them in order
// without any direct browser calls (which all fail with CORS).
var ytsMirrors = {
    '/api/yts': 'https://yts.ag',
    '/api/yts2': 'https://yts.lt',
    '/api/yts3': 'https://yts.rs',
    '/api/yts4': 'https://yts.am',
    '/api/yts5': 'https://yts1.mx',
    '/api/yts6': 'https://yts-official.app',
    '/api/yts7': 'https://yts.ninjaproxy1.com',
    '/api/yts8': 'https://yts.proxyninja.org',
};
// Sort longest keys first and match with trailing '/' so '/api/yts' never
// hijacks '/api/yts2'..'8' and rewrites them to '/api/v22'..'v28'.
var ytsProxyEntries = Object.fromEntries(Object.entries(ytsMirrors)
    .sort(function (_a, _b) {
    var a = _a[0];
    var b = _b[0];
    return b.length - a.length;
})
    .map(function (_a) {
    var route = _a[0], target = _a[1];
    return [
        "".concat(route, "/"),
        {
            target: target,
            changeOrigin: true,
            secure: true,
            rewrite: function (p) { return p.replace(new RegExp("^".concat(route, "/")), '/api/v2/'); },
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept': 'application/json, text/plain, */*',
                'Accept-Language': 'en-US,en;q=0.9',
                'Referer': "".concat(target, "/"),
                'Origin': target,
            },
        },
    ];
}));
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
        proxy: __assign(__assign({ '/api/tmdb': {
                target: 'https://api.themoviedb.org/3',
                changeOrigin: true,
                rewrite: function (path) { return path.replace(/^\/api\/tmdb/, ''); },
            } }, ytsProxyEntries), { '/api/eztv': {
                target: 'https://eztvx.to/api',
                changeOrigin: true,
                secure: true,
                rewrite: function (path) { return path.replace(/^\/api\/eztv/, ''); },
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                    'Accept': 'application/json, text/plain, */*',
                    'Referer': 'https://eztvx.to/',
                },
            }, '/api/kinocheck': {
                target: 'https://api.kinocheck.com',
                changeOrigin: true,
                secure: true,
                rewrite: function (path) { return path.replace(/^\/api\/kinocheck/, ''); },
                headers: __assign({ 'Accept': 'application/json' }, (process.env.KINOCHECK_API_KEY
                    ? { 'X-API-Key': process.env.KINOCHECK_API_KEY }
                    : {})),
            }, '/api/imdb': {
                target: 'https://v2.sg.media-imdb.com',
                changeOrigin: true,
                rewrite: function (path) { return path.replace(/^\/api\/imdb/, ''); },
            } }),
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
});
