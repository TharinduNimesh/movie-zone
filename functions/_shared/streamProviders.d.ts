export interface NormalizedStreamSource {
    id: string;
    provider: string;
    label: string;
    url: string;
    type: "hls" | "mp4";
    quality: string;
    headers?: Record<string, string>;
}
export interface NormalizedSubtitleTrack {
    lang: string;
    label: string;
    url: string;
}
export interface AggregatedStreamResponse {
    sources: NormalizedStreamSource[];
    subtitles: NormalizedSubtitleTrack[];
}
export interface StreamQuery {
    tmdbId: string;
    imdbId?: string;
    type: "movie" | "tv";
    season?: number;
    episode?: number;
}
export interface StreamEnv {
    STREAM_API_URLS?: string;
    STREAM_API_KEY?: string;
}
/**
 * Modular multi-tier stream aggregator.
 * Fans out across configured upstream stream APIs (via STREAM_API_URLS),
 * normalizes and deduplicates direct HLS/MP4 sources and subtitle tracks.
 */
export declare function aggregateStreams(query: StreamQuery, env: StreamEnv): Promise<AggregatedStreamResponse>;
