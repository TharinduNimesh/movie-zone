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
var QUALITY_RANK = {
    "4k": 5,
    "2160p": 5,
    "1080p": 4,
    "720p": 3,
    "480p": 2,
    auto: 1,
};
function getQualityScore(quality) {
    var q = quality.toLowerCase();
    for (var _i = 0, _a = Object.entries(QUALITY_RANK); _i < _a.length; _i++) {
        var _b = _a[_i], key = _b[0], rank = _b[1];
        if (q.includes(key))
            return rank;
    }
    return 0;
}
function inferStreamType(url, explicitType) {
    if (explicitType === "mp4" || /\.mp4(\?.*)?$/i.test(url))
        return "mp4";
    return "hls";
}
function queryConfiguredEndpoint(baseUrl, providerIndex, query, apiKey) {
    return __awaiter(this, void 0, void 0, function () {
        var target, headers, res, json, defaultProvider, sources, rawSubs, subtitles;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    target = new URL(baseUrl);
                    target.searchParams.set("tmdbId", query.tmdbId);
                    target.searchParams.set("type", query.type);
                    if (query.imdbId)
                        target.searchParams.set("imdbId", query.imdbId);
                    if (query.type === "tv" && query.season) {
                        target.searchParams.set("season", String(query.season));
                    }
                    if (query.type === "tv" && query.episode) {
                        target.searchParams.set("episode", String(query.episode));
                    }
                    headers = {
                        Accept: "application/json",
                        "User-Agent": "MovieZone-StreamAggregator/1.0",
                    };
                    if (apiKey) {
                        headers["X-API-Key"] = apiKey;
                    }
                    return [4 /*yield*/, fetch(target.toString(), {
                            signal: AbortSignal.timeout(5000),
                            headers: headers,
                        })];
                case 1:
                    res = _a.sent();
                    if (!res.ok)
                        return [2 /*return*/, { sources: [], subtitles: [] }];
                    return [4 /*yield*/, res.json()];
                case 2:
                    json = (_a.sent());
                    defaultProvider = target.hostname.replace(/^www\./, "");
                    sources = (json.sources || [])
                        .filter(function (s) {
                        var url = s.url || s.file || "";
                        return url.startsWith("https://") || url.startsWith("http://");
                    })
                        .map(function (s, idx) {
                        var url = (s.url || s.file || "").trim();
                        var quality = s.quality || "Auto";
                        var provider = s.provider || defaultProvider;
                        return __assign({ id: s.id || "source-".concat(providerIndex, "-").concat(idx + 1), provider: provider, label: s.label || s.name || "".concat(provider, " ").concat(quality), url: url, type: inferStreamType(url, s.type), quality: quality }, (s.headers && Object.keys(s.headers).length > 0
                            ? { headers: s.headers }
                            : {}));
                    });
                    rawSubs = json.subtitles || json.tracks || [];
                    subtitles = rawSubs
                        .filter(function (t) {
                        var url = t.url || t.file || "";
                        return url.startsWith("https://") || url.startsWith("http://");
                    })
                        .map(function (t) { return ({
                        lang: (t.lang || t.language || "en").slice(0, 8),
                        label: t.label || t.lang || t.language || "English",
                        url: (t.url || t.file || "").trim(),
                    }); });
                    return [2 /*return*/, { sources: sources, subtitles: subtitles }];
            }
        });
    });
}
/**
 * Modular multi-tier stream aggregator.
 * Fans out across configured upstream stream APIs (via STREAM_API_URLS),
 * normalizes and deduplicates direct HLS/MP4 sources and subtitle tracks.
 */
export function aggregateStreams(query, env) {
    return __awaiter(this, void 0, void 0, function () {
        var configuredUrls, settled, seenUrls, seenSubs, sources, subtitles, _i, settled_1, result, _a, _b, src, _c, _d, sub, subKey;
        return __generator(this, function (_e) {
            switch (_e.label) {
                case 0:
                    configuredUrls = (env.STREAM_API_URLS || "")
                        .split(",")
                        .map(function (u) { return u.trim(); })
                        .filter(function (u) { return u.startsWith("https://") || u.startsWith("http://"); });
                    if (configuredUrls.length === 0) {
                        return [2 /*return*/, { sources: [], subtitles: [] }];
                    }
                    return [4 /*yield*/, Promise.allSettled(configuredUrls.map(function (url, idx) {
                            return queryConfiguredEndpoint(url, idx + 1, query, env.STREAM_API_KEY);
                        }))];
                case 1:
                    settled = _e.sent();
                    seenUrls = new Set();
                    seenSubs = new Set();
                    sources = [];
                    subtitles = [];
                    for (_i = 0, settled_1 = settled; _i < settled_1.length; _i++) {
                        result = settled_1[_i];
                        if (result.status !== "fulfilled")
                            continue;
                        for (_a = 0, _b = result.value.sources; _a < _b.length; _a++) {
                            src = _b[_a];
                            if (seenUrls.has(src.url))
                                continue;
                            seenUrls.add(src.url);
                            sources.push(src);
                        }
                        for (_c = 0, _d = result.value.subtitles; _c < _d.length; _c++) {
                            sub = _d[_c];
                            subKey = "".concat(sub.lang, ":").concat(sub.url);
                            if (seenSubs.has(subKey))
                                continue;
                            seenSubs.add(subKey);
                            subtitles.push(sub);
                        }
                    }
                    sources.sort(function (a, b) { return getQualityScore(b.quality) - getQualityScore(a.quality); });
                    return [2 /*return*/, { sources: sources, subtitles: subtitles }];
            }
        });
    });
}
