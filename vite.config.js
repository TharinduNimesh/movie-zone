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
var __asyncValues = (this && this.__asyncValues) || function (o) {
    if (!Symbol.asyncIterator) throw new TypeError("Symbol.asyncIterator is not defined.");
    var m = o[Symbol.asyncIterator], i;
    return m ? m.call(o) : (o = typeof __values === "function" ? __values(o) : o[Symbol.iterator](), i = {}, verb("next"), verb("throw"), verb("return"), i[Symbol.asyncIterator] = function () { return this; }, i);
    function verb(n) { i[n] = o[n] && function (v) { return new Promise(function (resolve, reject) { v = o[n](v), settle(resolve, reject, v.done, v.value); }); }; }
    function settle(resolve, reject, d, v) { Promise.resolve(v).then(function(v) { resolve({ value: v, done: d }); }, reject); }
};
var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { Readable } from 'node:stream';
function buildHlsProxyUrl(targetUrl, referer, origin, extraHeaders) {
    var qs = new URLSearchParams({ url: targetUrl });
    var merged = __assign({}, (extraHeaders || {}));
    if (referer && !merged.Referer && !merged.referer)
        merged.Referer = referer;
    if (origin && !merged.Origin && !merged.origin)
        merged.Origin = origin;
    if (Object.keys(merged).length > 0) {
        qs.set('h', Buffer.from(JSON.stringify(merged), 'utf8').toString('base64url'));
    }
    return "/api/hls-proxy?".concat(qs.toString());
}
function rewriteM3u8Playlist(body, baseUrl, extraHeaders) {
    var resolveAndProxy = function (raw) {
        try {
            var resolved = new URL(raw.trim(), baseUrl).toString();
            return buildHlsProxyUrl(resolved, undefined, undefined, extraHeaders);
        }
        catch (_a) {
            return raw;
        }
    };
    return body
        .split(/\r?\n/)
        .map(function (line) {
        var trimmed = line.trim();
        if (!trimmed)
            return line;
        if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, function (_, uri) { return "URI=\"".concat(resolveAndProxy(uri), "\""); });
        }
        return resolveAndProxy(trimmed);
    })
        .join('\n');
}
function isStreamReachable(targetUrl, extraHeaders) {
    return __awaiter(this, void 0, void 0, function () {
        var hdrs, r, r2, _a;
        return __generator(this, function (_b) {
            switch (_b.label) {
                case 0:
                    _b.trys.push([0, 8, , 9]);
                    hdrs = __assign(__assign({}, (extraHeaders || {})), { Range: 'bytes=0-1' });
                    return [4 /*yield*/, fetch(targetUrl, {
                            headers: hdrs,
                            signal: AbortSignal.timeout(3500),
                        })];
                case 1:
                    r = _b.sent();
                    if (!r.body) return [3 /*break*/, 3];
                    return [4 /*yield*/, r.body.cancel().catch(function () { })];
                case 2:
                    _b.sent();
                    _b.label = 3;
                case 3:
                    if (r.status === 200 || r.status === 206)
                        return [2 /*return*/, true];
                    if (!(r.status === 403 && !hdrs['User-Agent'] && !hdrs['user-agent'])) return [3 /*break*/, 7];
                    return [4 /*yield*/, fetch(targetUrl, {
                            headers: __assign({ 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Accept: '*/*' }, hdrs),
                            signal: AbortSignal.timeout(3500),
                        })];
                case 4:
                    r2 = _b.sent();
                    if (!r2.body) return [3 /*break*/, 6];
                    return [4 /*yield*/, r2.body.cancel().catch(function () { })];
                case 5:
                    _b.sent();
                    _b.label = 6;
                case 6: return [2 /*return*/, r2.status === 200 || r2.status === 206];
                case 7: return [2 /*return*/, false];
                case 8:
                    _a = _b.sent();
                    return [2 /*return*/, false];
                case 9: return [2 /*return*/];
            }
        });
    });
}
function hlsProxyDevPlugin() {
    var DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    var RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
    var RETRY_DELAYS_MS = [350, 900];
    return {
        name: 'hls-proxy-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/hls-proxy', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var clientAborted, activeController, targetUrl, parsed, referer, origin_1, rawH, extraHeaders, parsedH, headers, upstream, lastError, _loop_1, attempt, state_1, errObj, detail, contentType, isPlaylist, text, rewritten, isSrt, srtText, vttText, _i, _a, h, v, stream_1, err_1, errObj, detail;
                var _b, _c;
                return __generator(this, function (_d) {
                    switch (_d.label) {
                        case 0:
                            res.setHeader('Access-Control-Allow-Origin', '*');
                            clientAborted = false;
                            activeController = null;
                            res.on('close', function () {
                                if (!res.writableEnded) {
                                    clientAborted = true;
                                    activeController === null || activeController === void 0 ? void 0 : activeController.abort();
                                }
                            });
                            targetUrl = '';
                            _d.label = 1;
                        case 1:
                            _d.trys.push([1, 13, , 14]);
                            parsed = new URL(req.url || '', 'http://localhost');
                            targetUrl = parsed.searchParams.get('url') || '';
                            referer = parsed.searchParams.get('referer') || '';
                            origin_1 = parsed.searchParams.get('origin') || '';
                            rawH = parsed.searchParams.get('h') || '';
                            if (!/^https?:\/\//i.test(targetUrl)) {
                                res.statusCode = 400;
                                res.end('Invalid url');
                                return [2 /*return*/];
                            }
                            extraHeaders = {};
                            if (rawH) {
                                try {
                                    parsedH = JSON.parse(Buffer.from(rawH, 'base64url').toString('utf8'));
                                    if (parsedH && typeof parsedH === 'object') {
                                        extraHeaders = parsedH;
                                    }
                                }
                                catch (_e) {
                                    // Ignore malformed header payload
                                }
                            }
                            if (referer && !extraHeaders.Referer && !extraHeaders.referer) {
                                extraHeaders.Referer = referer;
                            }
                            if (origin_1 && !extraHeaders.Origin && !extraHeaders.origin) {
                                extraHeaders.Origin = origin_1;
                            }
                            headers = __assign({}, extraHeaders);
                            if (req.headers.range)
                                headers['Range'] = String(req.headers.range);
                            upstream = null;
                            lastError = void 0;
                            _loop_1 = function (attempt) {
                                var controller, connectTimer, resp, minimalHeaders, err_2;
                                return __generator(this, function (_f) {
                                    switch (_f.label) {
                                        case 0:
                                            if (clientAborted)
                                                return [2 /*return*/, { value: void 0 }];
                                            controller = new AbortController();
                                            activeController = controller;
                                            connectTimer = setTimeout(function () { return controller.abort(); }, 20000);
                                            _f.label = 1;
                                        case 1:
                                            _f.trys.push([1, 15, 16, 17]);
                                            return [4 /*yield*/, fetch(targetUrl, {
                                                    headers: headers,
                                                    signal: controller.signal,
                                                })];
                                        case 2:
                                            resp = _f.sent();
                                            if (!(resp.status === 403 && !headers['User-Agent'] && !headers['user-agent'])) return [3 /*break*/, 6];
                                            if (!resp.body) return [3 /*break*/, 4];
                                            return [4 /*yield*/, resp.body.cancel().catch(function () { })];
                                        case 3:
                                            _f.sent();
                                            _f.label = 4;
                                        case 4: return [4 /*yield*/, fetch(targetUrl, {
                                                headers: __assign({ 'User-Agent': DEFAULT_UA, Accept: '*/*' }, headers),
                                                signal: controller.signal,
                                            })];
                                        case 5:
                                            resp = _f.sent();
                                            return [3 /*break*/, 10];
                                        case 6:
                                            if (!(resp.status === 428)) return [3 /*break*/, 10];
                                            if (!resp.body) return [3 /*break*/, 8];
                                            return [4 /*yield*/, resp.body.cancel().catch(function () { })];
                                        case 7:
                                            _f.sent();
                                            _f.label = 8;
                                        case 8:
                                            minimalHeaders = {};
                                            if (headers['Range'])
                                                minimalHeaders['Range'] = headers['Range'];
                                            if (headers['Cookie'])
                                                minimalHeaders['Cookie'] = headers['Cookie'];
                                            return [4 /*yield*/, fetch(targetUrl, {
                                                    headers: minimalHeaders,
                                                    signal: controller.signal,
                                                })];
                                        case 9:
                                            resp = _f.sent();
                                            _f.label = 10;
                                        case 10:
                                            if (!(RETRYABLE_STATUSES.has(resp.status) && attempt < 2 && !clientAborted)) return [3 /*break*/, 13];
                                            if (!resp.body) return [3 /*break*/, 12];
                                            return [4 /*yield*/, resp.body.cancel().catch(function () { })];
                                        case 11:
                                            _f.sent();
                                            _f.label = 12;
                                        case 12:
                                            lastError = new Error("HTTP ".concat(resp.status));
                                            return [3 /*break*/, 14];
                                        case 13:
                                            upstream = resp;
                                            return [2 /*return*/, "break"];
                                        case 14: return [3 /*break*/, 17];
                                        case 15:
                                            err_2 = _f.sent();
                                            lastError = err_2;
                                            if (clientAborted)
                                                return [2 /*return*/, { value: void 0 }];
                                            return [3 /*break*/, 17];
                                        case 16:
                                            clearTimeout(connectTimer);
                                            if (activeController === controller) {
                                                activeController = null;
                                            }
                                            return [7 /*endfinally*/];
                                        case 17:
                                            if (!(attempt < 2)) return [3 /*break*/, 19];
                                            return [4 /*yield*/, new Promise(function (resolve) { return setTimeout(resolve, RETRY_DELAYS_MS[attempt]); })];
                                        case 18:
                                            _f.sent();
                                            if (clientAborted)
                                                return [2 /*return*/, { value: void 0 }];
                                            _f.label = 19;
                                        case 19: return [2 /*return*/];
                                    }
                                });
                            };
                            attempt = 0;
                            _d.label = 2;
                        case 2:
                            if (!(attempt < 3)) return [3 /*break*/, 5];
                            return [5 /*yield**/, _loop_1(attempt)];
                        case 3:
                            state_1 = _d.sent();
                            if (typeof state_1 === "object")
                                return [2 /*return*/, state_1.value];
                            if (state_1 === "break")
                                return [3 /*break*/, 5];
                            _d.label = 4;
                        case 4:
                            attempt++;
                            return [3 /*break*/, 2];
                        case 5:
                            if (clientAborted)
                                return [2 /*return*/];
                            if (!upstream) {
                                errObj = lastError;
                                detail = ((_b = errObj === null || errObj === void 0 ? void 0 : errObj.cause) === null || _b === void 0 ? void 0 : _b.code) || (errObj === null || errObj === void 0 ? void 0 : errObj.code) || (errObj === null || errObj === void 0 ? void 0 : errObj.message) || 'unknown error';
                                console.warn('[hls-proxy] upstream failed:', targetUrl, detail);
                                if (!res.headersSent) {
                                    res.statusCode = 502;
                                    res.end('Proxy error');
                                }
                                else if (!res.destroyed) {
                                    res.destroy();
                                }
                                return [2 /*return*/];
                            }
                            if (!(!upstream.ok && upstream.status !== 206)) return [3 /*break*/, 8];
                            if (!upstream.body) return [3 /*break*/, 7];
                            return [4 /*yield*/, upstream.body.cancel().catch(function () { })];
                        case 6:
                            _d.sent();
                            _d.label = 7;
                        case 7:
                            res.statusCode = upstream.status;
                            res.end("Upstream error ".concat(upstream.status));
                            return [2 /*return*/];
                        case 8:
                            contentType = upstream.headers.get('content-type') || '';
                            isPlaylist = /mpegurl/i.test(contentType) || /\.m3u8(\?|$)/i.test(targetUrl);
                            if (!isPlaylist) return [3 /*break*/, 10];
                            return [4 /*yield*/, upstream.text()];
                        case 9:
                            text = _d.sent();
                            if (clientAborted)
                                return [2 /*return*/];
                            rewritten = text.trimStart().startsWith('#EXTM3U')
                                ? rewriteM3u8Playlist(text, upstream.url || targetUrl, extraHeaders)
                                : text;
                            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
                            res.end(rewritten);
                            return [2 /*return*/];
                        case 10:
                            isSrt = /\.srt(\?|$)/i.test(targetUrl) || /subrip/i.test(contentType);
                            if (!isSrt) return [3 /*break*/, 12];
                            return [4 /*yield*/, upstream.text()];
                        case 11:
                            srtText = _d.sent();
                            if (clientAborted)
                                return [2 /*return*/];
                            vttText = 'WEBVTT\n\n' +
                                srtText
                                    .replace(/^\uFEFF/, '')
                                    .replace(/\r\n/g, '\n')
                                    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
                            res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
                            res.end(vttText);
                            return [2 /*return*/];
                        case 12:
                            res.statusCode = upstream.status;
                            for (_i = 0, _a = ['content-type', 'content-length', 'content-range', 'accept-ranges']; _i < _a.length; _i++) {
                                h = _a[_i];
                                v = upstream.headers.get(h);
                                if (v)
                                    res.setHeader(h, v);
                            }
                            if (upstream.body) {
                                stream_1 = Readable.fromWeb(upstream.body);
                                stream_1.on('error', function () {
                                    if (!res.headersSent) {
                                        res.statusCode = 502;
                                        res.end('Proxy stream error');
                                    }
                                    else if (!res.destroyed) {
                                        res.destroy();
                                    }
                                });
                                res.on('error', function () {
                                    if (!stream_1.destroyed)
                                        stream_1.destroy();
                                });
                                res.on('close', function () {
                                    if (!res.writableEnded && !stream_1.destroyed)
                                        stream_1.destroy();
                                });
                                stream_1.pipe(res);
                            }
                            else {
                                res.end();
                            }
                            return [3 /*break*/, 14];
                        case 13:
                            err_1 = _d.sent();
                            if (clientAborted)
                                return [2 /*return*/];
                            errObj = err_1;
                            detail = ((_c = errObj === null || errObj === void 0 ? void 0 : errObj.cause) === null || _c === void 0 ? void 0 : _c.code) || (errObj === null || errObj === void 0 ? void 0 : errObj.code) || (errObj === null || errObj === void 0 ? void 0 : errObj.message) || 'unknown error';
                            console.warn('[hls-proxy] proxy error:', targetUrl || req.url, detail);
                            if (!res.headersSent) {
                                res.statusCode = 502;
                                res.end('Proxy error');
                            }
                            else if (!res.destroyed) {
                                res.destroy();
                            }
                            return [3 /*break*/, 14];
                        case 14: return [2 /*return*/];
                    }
                });
            }); });
        },
    };
}
function mediaDevPlugin() {
    var extractedCache = new Map();
    return {
        name: 'media-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/media', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var parsed, segments, type_1, mediaId_1, season_1, episode_1, title_1, year_1, sources_1, subtitles_1, r2Base, rel, hlsUrl, head, _a, apiUrls, apiKey_1, settled, _i, settled_1, r, _b, _c, s, _d, _e, sub, cacheKey, cached, pstreamModulePath_1, embedModulePath_1, pstreamTask, embedTask, _f, pstreamRes_1, embedRes_1, seenSubs_1, extractedList, primaryItem, primaryHeaders, primaryOk, consumetModulePath, _g, getFlixHQMovieStream, getFlixHQTvStream, getAnimeEpisodeStream, consumetRes, providerLabel_1, hdrs_1, seenSubs_2, _h, oldest, _j;
                var _this = this;
                var _k, _l, _m;
                return __generator(this, function (_o) {
                    switch (_o.label) {
                        case 0:
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            _o.label = 1;
                        case 1:
                            _o.trys.push([1, 22, , 23]);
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
                            title_1 = (parsed.searchParams.get('title') || '').trim();
                            year_1 = (parsed.searchParams.get('year') || '').trim();
                            sources_1 = [];
                            subtitles_1 = [];
                            r2Base = (process.env.MEDIA_R2_BASE_URL || '').replace(/\/+$/, '');
                            if (!r2Base) return [3 /*break*/, 5];
                            rel = type_1 === 'tv' && season_1 && episode_1
                                ? "tv/".concat(mediaId_1, "/s").concat(season_1, "e").concat(episode_1)
                                : "movie/".concat(mediaId_1);
                            hlsUrl = "".concat(r2Base, "/").concat(rel, "/master.m3u8");
                            _o.label = 2;
                        case 2:
                            _o.trys.push([2, 4, , 5]);
                            return [4 /*yield*/, fetch(hlsUrl, { method: 'HEAD', signal: AbortSignal.timeout(4000) })];
                        case 3:
                            head = _o.sent();
                            if (head.ok) {
                                sources_1.push({
                                    id: 'r2-primary-hls',
                                    label: 'Primary CDN (HLS)',
                                    url: hlsUrl,
                                    format: 'hls',
                                    quality: '1080p',
                                });
                            }
                            return [3 /*break*/, 5];
                        case 4:
                            _a = _o.sent();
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
                            settled = _o.sent();
                            for (_i = 0, settled_1 = settled; _i < settled_1.length; _i++) {
                                r = settled_1[_i];
                                if (r.status !== 'fulfilled')
                                    continue;
                                for (_b = 0, _c = r.value.sources || []; _b < _c.length; _b++) {
                                    s = _c[_b];
                                    if (!s.url)
                                        continue;
                                    sources_1.push({
                                        id: s.id || "cdn-".concat(sources_1.length + 1),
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
                                    subtitles_1.push({
                                        lang: sub.lang || 'en',
                                        label: sub.label || sub.lang || 'English',
                                        url: sub.url,
                                    });
                                }
                            }
                            _o.label = 7;
                        case 7:
                            if (!(sources_1.length === 0)) return [3 /*break*/, 21];
                            cacheKey = "".concat(type_1, ":").concat(mediaId_1, ":").concat(season_1 !== null && season_1 !== void 0 ? season_1 : 0, ":").concat(episode_1 !== null && episode_1 !== void 0 ? episode_1 : 0);
                            cached = extractedCache.get(cacheKey);
                            if (cached && cached.expiresAt > Date.now()) {
                                res.end(JSON.stringify({ sources: cached.sources, subtitles: cached.subtitles }));
                                return [2 /*return*/];
                            }
                            pstreamModulePath_1 = './providers/pstream.js';
                            embedModulePath_1 = './providers/embedExtractor.js';
                            pstreamTask = title_1
                                ? (function () { return __awaiter(_this, void 0, void 0, function () {
                                    var extractPStream, _a;
                                    return __generator(this, function (_b) {
                                        switch (_b.label) {
                                            case 0:
                                                _b.trys.push([0, 3, , 4]);
                                                return [4 /*yield*/, import(/* @vite-ignore */ pstreamModulePath_1)];
                                            case 1:
                                                extractPStream = (_b.sent()).extractPStream;
                                                return [4 /*yield*/, extractPStream({
                                                        tmdbId: mediaId_1,
                                                        title: title_1,
                                                        releaseYear: year_1 || undefined,
                                                        type: type_1,
                                                        season: season_1 ? Number(season_1) : 1,
                                                        episode: episode_1 ? Number(episode_1) : 1,
                                                    })];
                                            case 2: return [2 /*return*/, _b.sent()];
                                            case 3:
                                                _a = _b.sent();
                                                return [2 /*return*/, null];
                                            case 4: return [2 /*return*/];
                                        }
                                    });
                                }); })()
                                : Promise.resolve(null);
                            embedTask = (function () { return __awaiter(_this, void 0, void 0, function () {
                                var embedUrl, extractM3u8FromEmbed, _a;
                                return __generator(this, function (_b) {
                                    switch (_b.label) {
                                        case 0:
                                            embedUrl = type_1 === 'tv' && season_1 && episode_1
                                                ? "https://vidlink.pro/tv/".concat(mediaId_1, "/").concat(season_1, "/").concat(episode_1)
                                                : "https://vidlink.pro/movie/".concat(mediaId_1);
                                            _b.label = 1;
                                        case 1:
                                            _b.trys.push([1, 4, , 5]);
                                            return [4 /*yield*/, import(
                                                /* @vite-ignore */ embedModulePath_1)];
                                        case 2:
                                            extractM3u8FromEmbed = (_b.sent()).extractM3u8FromEmbed;
                                            return [4 /*yield*/, extractM3u8FromEmbed(embedUrl)];
                                        case 3: return [2 /*return*/, _b.sent()];
                                        case 4:
                                            _a = _b.sent();
                                            return [2 /*return*/, null];
                                        case 5: return [2 /*return*/];
                                    }
                                });
                            }); })();
                            return [4 /*yield*/, Promise.all([pstreamTask, embedTask])];
                        case 8:
                            _f = _o.sent(), pstreamRes_1 = _f[0], embedRes_1 = _f[1];
                            seenSubs_1 = new Set();
                            if ((_k = pstreamRes_1 === null || pstreamRes_1 === void 0 ? void 0 : pstreamRes_1.sources) === null || _k === void 0 ? void 0 : _k.length) {
                                pstreamRes_1.sources.forEach(function (item, idx) {
                                    sources_1.push({
                                        id: "pstream-".concat(pstreamRes_1.sourceId, "-").concat(idx + 1),
                                        provider: 'direct-1',
                                        label: "Direct 1 (".concat(item.quality, ")"),
                                        url: buildHlsProxyUrl(item.url, undefined, undefined, item.headers),
                                        format: item.type,
                                        quality: item.quality,
                                    });
                                });
                                pstreamRes_1.subtitles.forEach(function (sub) {
                                    if (!sub.url || seenSubs_1.has(sub.label))
                                        return;
                                    seenSubs_1.add(sub.label);
                                    subtitles_1.push({
                                        lang: sub.lang,
                                        label: sub.label,
                                        url: buildHlsProxyUrl(sub.url),
                                    });
                                });
                            }
                            if (!(embedRes_1 === null || embedRes_1 === void 0 ? void 0 : embedRes_1.url)) return [3 /*break*/, 10];
                            extractedList = Array.isArray(embedRes_1.sources) && embedRes_1.sources.length > 0
                                ? embedRes_1.sources
                                : [embedRes_1];
                            primaryItem = extractedList[0];
                            primaryHeaders = __assign({}, (primaryItem.headers || {}));
                            if (primaryItem.referer && !primaryHeaders.Referer && !primaryHeaders.referer) {
                                primaryHeaders.Referer = primaryItem.referer;
                            }
                            if (primaryItem.origin && !primaryHeaders.Origin && !primaryHeaders.origin) {
                                primaryHeaders.Origin = primaryItem.origin;
                            }
                            return [4 /*yield*/, isStreamReachable(primaryItem.url, primaryHeaders)];
                        case 9:
                            primaryOk = _o.sent();
                            if (primaryOk) {
                                extractedList.forEach(function (item, idx) {
                                    var format = item.type === 'mp4' || /\.mp4(\?|$)/i.test(item.url) ? 'mp4' : 'hls';
                                    var quality = item.quality || 'Auto';
                                    sources_1.push({
                                        id: "embed-vidlink-".concat(idx + 1),
                                        provider: 'direct-2',
                                        label: "Direct 2 (".concat(quality, ")"),
                                        url: buildHlsProxyUrl(item.url, item.referer, item.origin, item.headers),
                                        format: format,
                                        quality: quality,
                                    });
                                });
                                embedRes_1.subtitles.forEach(function (sub, idx) {
                                    var lbl = sub.label || "Subtitle ".concat(idx + 1);
                                    if (!sub.url || seenSubs_1.has(lbl))
                                        return;
                                    seenSubs_1.add(lbl);
                                    subtitles_1.push({
                                        lang: sub.lang || "sub-".concat(idx + 1),
                                        label: lbl,
                                        url: buildHlsProxyUrl(sub.url, embedRes_1.referer, embedRes_1.origin),
                                    });
                                });
                            }
                            _o.label = 10;
                        case 10:
                            if (!(sources_1.length === 0 && title_1)) return [3 /*break*/, 20];
                            _o.label = 11;
                        case 11:
                            _o.trys.push([11, 19, , 20]);
                            consumetModulePath = './providers/consumet.js';
                            return [4 /*yield*/, import(/* @vite-ignore */ consumetModulePath)];
                        case 12:
                            _g = (_o.sent()), getFlixHQMovieStream = _g.getFlixHQMovieStream, getFlixHQTvStream = _g.getFlixHQTvStream, getAnimeEpisodeStream = _g.getAnimeEpisodeStream;
                            consumetRes = null;
                            providerLabel_1 = 'FlixHQ';
                            if (!(type_1 === 'tv')) return [3 /*break*/, 16];
                            return [4 /*yield*/, getFlixHQTvStream(title_1, Number(season_1 || 1), Number(episode_1 || 1)).catch(function () { return null; })];
                        case 13:
                            consumetRes = _o.sent();
                            if (!!((_l = consumetRes === null || consumetRes === void 0 ? void 0 : consumetRes.sources) === null || _l === void 0 ? void 0 : _l.length)) return [3 /*break*/, 15];
                            providerLabel_1 = 'HiAnime';
                            return [4 /*yield*/, getAnimeEpisodeStream(title_1, Number(episode_1 || 1)).catch(function () { return null; })];
                        case 14:
                            consumetRes = _o.sent();
                            _o.label = 15;
                        case 15: return [3 /*break*/, 18];
                        case 16: return [4 /*yield*/, getFlixHQMovieStream(title_1).catch(function () { return null; })];
                        case 17:
                            consumetRes = _o.sent();
                            _o.label = 18;
                        case 18:
                            if ((_m = consumetRes === null || consumetRes === void 0 ? void 0 : consumetRes.sources) === null || _m === void 0 ? void 0 : _m.length) {
                                hdrs_1 = consumetRes.headers || {};
                                consumetRes.sources.forEach(function (s, idx) {
                                    if (!(s === null || s === void 0 ? void 0 : s.url))
                                        return;
                                    var format = s.isM3U8 || /\.m3u8(\?|$)/i.test(s.url) ? 'hls' : 'mp4';
                                    var quality = s.quality || 'Auto';
                                    sources_1.push({
                                        id: "consumet-".concat(idx + 1),
                                        label: "".concat(providerLabel_1, " ").concat(quality, " (").concat(format.toUpperCase(), ")"),
                                        url: buildHlsProxyUrl(s.url, undefined, undefined, hdrs_1),
                                        format: format,
                                        quality: quality,
                                    });
                                });
                                seenSubs_2 = new Set(subtitles_1.map(function (s) { return s.url; }));
                                (consumetRes.subtitles || []).forEach(function (sub, idx) {
                                    if (!(sub === null || sub === void 0 ? void 0 : sub.url) || seenSubs_2.has(sub.url))
                                        return;
                                    seenSubs_2.add(sub.url);
                                    var langLabel = sub.lang || "Subtitle ".concat(idx + 1);
                                    subtitles_1.push({
                                        lang: langLabel.slice(0, 12),
                                        label: langLabel,
                                        url: buildHlsProxyUrl(sub.url, undefined, undefined, hdrs_1),
                                    });
                                });
                            }
                            return [3 /*break*/, 20];
                        case 19:
                            _h = _o.sent();
                            return [3 /*break*/, 20];
                        case 20:
                            if (sources_1.length > 0) {
                                if (extractedCache.size >= 30) {
                                    oldest = extractedCache.keys().next().value;
                                    if (oldest !== undefined)
                                        extractedCache.delete(oldest);
                                }
                                extractedCache.set(cacheKey, {
                                    sources: __spreadArray([], sources_1, true),
                                    subtitles: __spreadArray([], subtitles_1, true),
                                    expiresAt: Date.now() + 5 * 60 * 1000,
                                });
                            }
                            _o.label = 21;
                        case 21:
                            res.end(JSON.stringify({ sources: sources_1, subtitles: subtitles_1 }));
                            return [3 /*break*/, 23];
                        case 22:
                            _j = _o.sent();
                            res.end(JSON.stringify({ sources: [], subtitles: [] }));
                            return [3 /*break*/, 23];
                        case 23: return [2 /*return*/];
                    }
                });
            }); });
        },
    };
}
function magnetsDevPlugin() {
    return {
        name: 'magnets-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/magnets', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var parsed, imdbId, type, season, episode, magnetsModulePath, _a, getTorrentioMagnets, getEztvMagnets, magnets, _b;
                return __generator(this, function (_c) {
                    switch (_c.label) {
                        case 0:
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            res.setHeader('Access-Control-Allow-Origin', '*');
                            _c.label = 1;
                        case 1:
                            _c.trys.push([1, 6, , 7]);
                            parsed = new URL(req.url || '', 'http://localhost');
                            imdbId = (parsed.searchParams.get('imdbId') || '').trim();
                            type = parsed.searchParams.get('type') === 'tv' ? 'tv' : 'movie';
                            season = parseInt(parsed.searchParams.get('season') || '1', 10) || 1;
                            episode = parseInt(parsed.searchParams.get('episode') || '1', 10) || 1;
                            if (!/^tt\d{5,10}$/i.test(imdbId)) {
                                res.statusCode = 400;
                                res.end(JSON.stringify({ magnets: [], error: 'Valid imdbId (tt...) is required' }));
                                return [2 /*return*/];
                            }
                            magnetsModulePath = './providers/magnets.js';
                            return [4 /*yield*/, import(
                                /* @vite-ignore */ magnetsModulePath)];
                        case 2:
                            _a = (_c.sent()), getTorrentioMagnets = _a.getTorrentioMagnets, getEztvMagnets = _a.getEztvMagnets;
                            return [4 /*yield*/, getTorrentioMagnets({ imdbId: imdbId, type: type, season: season, episode: episode }).catch(function () { return []; })];
                        case 3:
                            magnets = _c.sent();
                            if (!(magnets.length === 0 && type === 'tv')) return [3 /*break*/, 5];
                            return [4 /*yield*/, getEztvMagnets(imdbId, season, episode).catch(function () { return []; })];
                        case 4:
                            magnets = _c.sent();
                            _c.label = 5;
                        case 5:
                            res.end(JSON.stringify({ magnets: magnets }));
                            return [3 /*break*/, 7];
                        case 6:
                            _b = _c.sent();
                            res.end(JSON.stringify({ magnets: [] }));
                            return [3 /*break*/, 7];
                        case 7: return [2 /*return*/];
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
function translateSubDevPlugin() {
    var buildSystemInstruction = function (targetLang, targetLangName) {
        var langLabel = targetLangName ? "".concat(targetLangName, " (").concat(targetLang, ")") : targetLang;
        var sinhalaRule = targetLang.toLowerCase() === 'si'
            ? "\n- Because the target is Sinhala (si), you MUST write natural everyday spoken Sri Lankan Sinhala (\u0D9A\u0DAE\u0DB1 \u0DC3\u0DD2\u0D82\u0DC4\u0DBD) used in real conversation and modern movie subtitles \u2014 NEVER stiff/textbook written Sinhala.\n  - Prefer natural spoken forms like: \u0D94\u0DBA\u0DCF / \u0DB8\u0DDA\u0D9A / \u0D92\u0D9A / \u0D9A\u0DBB\u0DB1\u0DCA\u0DB1 \u0DB6\u0DD1 / \u0D9A\u0DBB\u0DB1\u0DCA\u0DB1\u0DDA \u0DB1\u0DD1 / \u0D9A\u0DDC\u0DC4\u0DDC\u0DB8\u0DAF? / \u0DB8\u0DDC\u0D9A\u0D9A\u0DCA\u0DAF? / \u0DB8\u0DDC\u0D9A\u0DAF \u0DC0\u0DD4\u0DAB\u0DDA? / \u0DAF\u0DB1\u0DCA\u0DB1\u0DC0\u0DCF / \u0DAF\u0DB1\u0DCA\u0DB1\u0DDA \u0DB1\u0DD1 / \u0D89\u0DB1\u0DCA\u0DB1\u0DC0\u0DCF / \u0D9C\u0DD2\u0DBA\u0DCF / \u0D86\u0DC0\u0DCF.\n  - Use natural \"\u0D94\u0DBA\u0DCF / \u0D94\u0DBA\u0DCF\u0DA7\" for everyday conversation, and only use harsh/casual \"\u0D8B\u0DB9 / \u0DAD\u0DB8\u0DD4\u0DC3\u0DDA\" when the character's tone is genuinely angry or rough.\n  - Avoid formal literary/bookish forms like: \u0D94\u0DB6 / \u0D9A\u0DC5 \u0DB1\u0DDC\u0DC4\u0DD0\u0D9A / \u0DB1\u0DDC\u0DB8\u0DD0\u0DAD / \u0D9A\u0DD9\u0DC3\u0DDA\u0DAF? / \u0D9A\u0DD4\u0DB8\u0D9A\u0DCA\u0DAF? / \u0DC3\u0DD2\u0DAF\u0DD4 \u0DC0\u0DD6\u0DBA\u0DDA\u0DAF? / \u0DC3\u0DD2\u0DA7\u0DD2\u0DBA\u0DD2 / \u0DB4\u0DD0\u0DC0\u0DC3\u0DD3\u0DBA / \u0D9C\u0DD2\u0DBA\u0DDA\u0DBA."
            : '';
        return "You are an expert movie and TV subtitle localizer translating sequential dialogue cues into ".concat(langLabel, ".\n\nRules:\n- Read all lines together as one continuous scene so you understand speaker tone, gender/relationship context, and sentences split across adjacent cues.\n- Return a JSON object with a \"translations\" array of strings whose length and index order MUST match the input array 1-to-1 (never merge, drop, or reorder indices).\n- If one sentence spans 2 or 3 consecutive cues, translate the full sentence mentally for natural word order, then split the translated wording cleanly across those exact cue positions so each cue aligns with its timing.\n- Use natural, conversational everyday spoken dialogue \u2014 never stiff, literal, or textbook phrasing. Translate idioms, slang, and exclamations by meaning and emotion.\n- Keep cues concise and easy to read on screen, and preserve leading \"- \" speaker dashes for two-speaker dialogue cues.\n- Preserve short sound tags like [sighs] or \u266A if present by adapting or keeping them brief.").concat(sinhalaRule);
    };
    return {
        name: 'translate-sub-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/translate-sub', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var chunks, totalBytes, chunk, buf, e_1_1, payload, rawLines, targetLang, targetLangName, lines_1, envVars, apiKey, configuredModel, candidateModels, requestBody, clientAborted_1, activeController_1, _loop_2, _i, candidateModels_1, model, state_2, _a;
                var _b, req_1, req_1_1;
                var _c, e_1, _d, _e;
                var _f, _g, _h, _j, _k;
                return __generator(this, function (_l) {
                    switch (_l.label) {
                        case 0:
                            res.setHeader('Access-Control-Allow-Origin', '*');
                            res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
                            res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
                            res.setHeader('Cache-Control', 'no-store');
                            if (req.method === 'OPTIONS') {
                                res.statusCode = 204;
                                res.end();
                                return [2 /*return*/];
                            }
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            if (req.method !== 'POST') {
                                res.statusCode = 405;
                                res.end(JSON.stringify({ available: false, reason: 'method_not_allowed' }));
                                return [2 /*return*/];
                            }
                            _l.label = 1;
                        case 1:
                            _l.trys.push([1, 18, , 19]);
                            chunks = [];
                            totalBytes = 0;
                            _l.label = 2;
                        case 2:
                            _l.trys.push([2, 7, 8, 13]);
                            _b = true, req_1 = __asyncValues(req);
                            _l.label = 3;
                        case 3: return [4 /*yield*/, req_1.next()];
                        case 4:
                            if (!(req_1_1 = _l.sent(), _c = req_1_1.done, !_c)) return [3 /*break*/, 6];
                            _e = req_1_1.value;
                            _b = false;
                            chunk = _e;
                            buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                            totalBytes += buf.length;
                            if (totalBytes > 512 * 1024) {
                                res.statusCode = 413;
                                res.end(JSON.stringify({ available: false, reason: 'payload_too_large' }));
                                return [2 /*return*/];
                            }
                            chunks.push(buf);
                            _l.label = 5;
                        case 5:
                            _b = true;
                            return [3 /*break*/, 3];
                        case 6: return [3 /*break*/, 13];
                        case 7:
                            e_1_1 = _l.sent();
                            e_1 = { error: e_1_1 };
                            return [3 /*break*/, 13];
                        case 8:
                            _l.trys.push([8, , 11, 12]);
                            if (!(!_b && !_c && (_d = req_1.return))) return [3 /*break*/, 10];
                            return [4 /*yield*/, _d.call(req_1)];
                        case 9:
                            _l.sent();
                            _l.label = 10;
                        case 10: return [3 /*break*/, 12];
                        case 11:
                            if (e_1) throw e_1.error;
                            return [7 /*endfinally*/];
                        case 12: return [7 /*endfinally*/];
                        case 13:
                            payload = void 0;
                            try {
                                payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                            }
                            catch (_m) {
                                res.statusCode = 400;
                                res.end(JSON.stringify({ available: false, reason: 'invalid_json' }));
                                return [2 /*return*/];
                            }
                            rawLines = payload === null || payload === void 0 ? void 0 : payload.lines;
                            targetLang = typeof (payload === null || payload === void 0 ? void 0 : payload.targetLang) === 'string' ? payload.targetLang.trim() : '';
                            targetLangName = typeof (payload === null || payload === void 0 ? void 0 : payload.targetLangName) === 'string'
                                ? payload.targetLangName.trim()
                                : undefined;
                            if (!Array.isArray(rawLines) ||
                                rawLines.length === 0 ||
                                rawLines.length > 60 ||
                                !targetLang) {
                                res.statusCode = 400;
                                res.end(JSON.stringify({ available: false, reason: 'invalid_request' }));
                                return [2 /*return*/];
                            }
                            lines_1 = rawLines.map(function (item) {
                                return typeof item === 'string' ? item : String(item !== null && item !== void 0 ? item : '');
                            });
                            envVars = loadEnv('development', process.cwd(), '');
                            apiKey = (process.env.GEMINI_API_KEY ||
                                process.env.GOOGLE_AI_API_KEY ||
                                envVars.GEMINI_API_KEY ||
                                envVars.GOOGLE_AI_API_KEY ||
                                '').trim();
                            if (!apiKey) {
                                res.end(JSON.stringify({ available: false, reason: 'no_key' }));
                                return [2 /*return*/];
                            }
                            configuredModel = (process.env.GEMINI_MODEL ||
                                envVars.GEMINI_MODEL ||
                                '').trim();
                            candidateModels = Array.from(new Set((configuredModel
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
                                ]).filter(Boolean)));
                            requestBody = JSON.stringify({
                                systemInstruction: {
                                    parts: [{ text: buildSystemInstruction(targetLang, targetLangName) }],
                                },
                                contents: [
                                    {
                                        role: 'user',
                                        parts: [
                                            {
                                                text: JSON.stringify({
                                                    targetLang: targetLang,
                                                    count: lines_1.length,
                                                    lines: lines_1,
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
                            clientAborted_1 = false;
                            activeController_1 = null;
                            req.on('close', function () {
                                if (!res.writableEnded) {
                                    clientAborted_1 = true;
                                    activeController_1 === null || activeController_1 === void 0 ? void 0 : activeController_1.abort();
                                }
                            });
                            _loop_2 = function (model) {
                                var endpoint, controller, timer, upstream, errSnippet, data, rawText, parsed, err_3, msg;
                                return __generator(this, function (_o) {
                                    switch (_o.label) {
                                        case 0:
                                            if (clientAborted_1)
                                                return [2 /*return*/, { value: void 0 }];
                                            endpoint = "https://generativelanguage.googleapis.com/v1beta/models/".concat(encodeURIComponent(model), ":generateContent?key=").concat(encodeURIComponent(apiKey));
                                            controller = new AbortController();
                                            activeController_1 = controller;
                                            timer = setTimeout(function () { return controller.abort(); }, 20000);
                                            _o.label = 1;
                                        case 1:
                                            _o.trys.push([1, 6, 7, 8]);
                                            return [4 /*yield*/, fetch(endpoint, {
                                                    method: 'POST',
                                                    signal: controller.signal,
                                                    headers: { 'Content-Type': 'application/json' },
                                                    body: requestBody,
                                                })];
                                        case 2:
                                            upstream = _o.sent();
                                            if (!!upstream.ok) return [3 /*break*/, 4];
                                            return [4 /*yield*/, upstream.text().catch(function () { return ''; })];
                                        case 3:
                                            errSnippet = (_o.sent()).slice(0, 180);
                                            console.warn('[translate-sub] Gemini upstream HTTP', model, upstream.status, errSnippet);
                                            if (upstream.status === 404 ||
                                                upstream.status === 503 ||
                                                upstream.status === 429) {
                                                return [2 /*return*/, "continue"];
                                            }
                                            res.end(JSON.stringify({ available: false, reason: 'upstream_error' }));
                                            return [2 /*return*/, { value: void 0 }];
                                        case 4: return [4 /*yield*/, upstream.json()];
                                        case 5:
                                            data = (_o.sent());
                                            rawText = (_k = (_j = (_h = (_g = (_f = data.candidates) === null || _f === void 0 ? void 0 : _f[0]) === null || _g === void 0 ? void 0 : _g.content) === null || _h === void 0 ? void 0 : _h.parts) === null || _j === void 0 ? void 0 : _j[0]) === null || _k === void 0 ? void 0 : _k.text;
                                            if (!rawText) {
                                                return [2 /*return*/, "continue"];
                                            }
                                            parsed = JSON.parse(rawText);
                                            if (!Array.isArray(parsed.translations) ||
                                                parsed.translations.length !== lines_1.length) {
                                                return [2 /*return*/, "continue"];
                                            }
                                            res.end(JSON.stringify({
                                                available: true,
                                                engine: 'gemini',
                                                model: model,
                                                translations: parsed.translations.map(function (t, idx) {
                                                    var s = typeof t === 'string' ? t.trim() : '';
                                                    return s || lines_1[idx];
                                                }),
                                            }));
                                            return [2 /*return*/, { value: void 0 }];
                                        case 6:
                                            err_3 = _o.sent();
                                            if (clientAborted_1)
                                                return [2 /*return*/, { value: void 0 }];
                                            msg = err_3 instanceof Error ? err_3.message : 'unknown';
                                            console.warn('[translate-sub] Gemini request failed', model, msg);
                                            return [2 /*return*/, "continue"];
                                        case 7:
                                            clearTimeout(timer);
                                            if (activeController_1 === controller) {
                                                activeController_1 = null;
                                            }
                                            return [7 /*endfinally*/];
                                        case 8: return [2 /*return*/];
                                    }
                                });
                            };
                            _i = 0, candidateModels_1 = candidateModels;
                            _l.label = 14;
                        case 14:
                            if (!(_i < candidateModels_1.length)) return [3 /*break*/, 17];
                            model = candidateModels_1[_i];
                            return [5 /*yield**/, _loop_2(model)];
                        case 15:
                            state_2 = _l.sent();
                            if (typeof state_2 === "object")
                                return [2 /*return*/, state_2.value];
                            _l.label = 16;
                        case 16:
                            _i++;
                            return [3 /*break*/, 14];
                        case 17:
                            if (!clientAborted_1 && !res.headersSent) {
                                res.end(JSON.stringify({ available: false, reason: 'upstream_error' }));
                            }
                            return [3 /*break*/, 19];
                        case 18:
                            _a = _l.sent();
                            if (!res.headersSent) {
                                res.end(JSON.stringify({ available: false, reason: 'upstream_error' }));
                            }
                            return [3 /*break*/, 19];
                        case 19: return [2 /*return*/];
                    }
                });
            }); });
        },
    };
}
function torrentFileDevPlugin() {
    var sanitizeFileName = function (raw) {
        var cleaned = raw
            .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
            .replace(/\s+/g, '.')
            .replace(/\.+/g, '.')
            .replace(/^\.+|\.+$/g, '')
            .slice(0, 120);
        return cleaned || 'movie';
    };
    var buildCandidateUrls = function (rawUrl, rawHash) {
        var urls = [];
        var seen = new Set();
        var add = function (u) {
            if (u && /^https?:\/\//i.test(u) && !seen.has(u)) {
                seen.add(u);
                urls.push(u);
            }
        };
        var hash = rawHash.trim();
        if (!/^[a-fA-F0-9]{32,40}$/.test(hash)) {
            var match = rawUrl.match(/([a-fA-F0-9]{40})/);
            if (match)
                hash = match[1];
        }
        if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
            add(rawUrl);
            var ytsMatch = rawUrl.match(/\/torrent\/download\/([a-fA-F0-9]{32,40})/i);
            if (ytsMatch) {
                add("https://yts.ag/torrent/download/".concat(ytsMatch[1]));
                add("https://yts.lt/torrent/download/".concat(ytsMatch[1]));
                add("https://yts.rs/torrent/download/".concat(ytsMatch[1]));
            }
        }
        if (/^[a-fA-F0-9]{32,40}$/.test(hash)) {
            add("https://itorrents.org/torrent/".concat(hash.toUpperCase(), ".torrent"));
            add("https://yts.ag/torrent/download/".concat(hash.toUpperCase()));
            add("https://yts.lt/torrent/download/".concat(hash.toUpperCase()));
        }
        return urls;
    };
    return {
        name: 'torrent-file-dev-middleware',
        configureServer: function (server) {
            var _this = this;
            server.middlewares.use('/api/torrent-file', function (req, res) { return __awaiter(_this, void 0, void 0, function () {
                var parsed, rawUrl, rawHash, rawName, candidates, _i, candidates_1, target, upstream, buf, _a, _b, fileName, _c;
                return __generator(this, function (_d) {
                    switch (_d.label) {
                        case 0:
                            res.setHeader('Access-Control-Allow-Origin', '*');
                            if (req.method === 'OPTIONS') {
                                res.statusCode = 204;
                                res.end();
                                return [2 /*return*/];
                            }
                            parsed = new URL(req.url || '', 'http://localhost');
                            rawUrl = (parsed.searchParams.get('url') || '').trim();
                            rawHash = (parsed.searchParams.get('hash') || '').trim();
                            rawName = (parsed.searchParams.get('name') || 'movie').trim();
                            candidates = buildCandidateUrls(rawUrl, rawHash);
                            if (candidates.length === 0) {
                                res.statusCode = 400;
                                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                                res.end(JSON.stringify({ error: 'Missing valid torrent url or hash' }));
                                return [2 /*return*/];
                            }
                            _i = 0, candidates_1 = candidates;
                            _d.label = 1;
                        case 1:
                            if (!(_i < candidates_1.length)) return [3 /*break*/, 7];
                            target = candidates_1[_i];
                            _d.label = 2;
                        case 2:
                            _d.trys.push([2, 5, , 6]);
                            return [4 /*yield*/, fetch(target, {
                                    headers: {
                                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                                        Accept: 'application/x-bittorrent, application/octet-stream, */*',
                                    },
                                    signal: AbortSignal.timeout(8000),
                                })];
                        case 3:
                            upstream = _d.sent();
                            if (!upstream.ok)
                                return [3 /*break*/, 6];
                            _b = (_a = Buffer).from;
                            return [4 /*yield*/, upstream.arrayBuffer()];
                        case 4:
                            buf = _b.apply(_a, [_d.sent()]);
                            if (buf.length < 100 || buf[0] !== 0x64)
                                return [3 /*break*/, 6];
                            fileName = "".concat(sanitizeFileName(rawName), ".torrent");
                            res.statusCode = 200;
                            res.setHeader('Content-Type', 'application/x-bittorrent');
                            res.setHeader('Content-Disposition', "attachment; filename=\"".concat(fileName, "\""));
                            res.end(buf);
                            return [2 /*return*/];
                        case 5:
                            _c = _d.sent();
                            return [3 /*break*/, 6];
                        case 6:
                            _i++;
                            return [3 /*break*/, 1];
                        case 7:
                            res.statusCode = 404;
                            res.setHeader('Content-Type', 'application/json; charset=utf-8');
                            res.end(JSON.stringify({ error: 'Torrent file not cached on mirrors' }));
                            return [2 /*return*/];
                    }
                });
            }); });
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
