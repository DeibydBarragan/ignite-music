'use strict';

const { ExtractorPlugin, Playlist, Song, DisTubeError } = /** @type {any} */ (require('distube'));
const config = require('../config');
const { mediaInfo } = require('./media-cache');
const ytdlp = require('./ytdlp');
const { getRelay } = require('./relay');
const { TTLCache } = require('../core/cache');
const { isBotCheck } = require('../core/youtube-guards');
const { setTimeout: sleep } = require('node:timers/promises');
const log = require('../core/logger').createLogger('extractor');
const { searchVideosDirect, searchPlaylistsDirect, getRelatedMixDirect } = require('./innertube');
const {
    AUDIO_FORMAT,
    INNERTUBE_TIMEOUT_MS,
    VIDEO_ID,
    YtDlpBase,
    isLyricSong,
    isLyricTitle,
    guildIdOf,
    streamTtl,
    parseYouTubeUrl,
    watchUrl,
    directSongInfo,
    isPlayableRelated,
    splitYouTubeTitle,
    youtubeInfo,
    relayStream,
} = require('./plugins-base');
const { GenericPlugin, RelayedDirectLinkPlugin } = require('./plugins-generic');

class YouTubePlugin extends ExtractorPlugin {
    /**
     * @param {{ runner?: any, relay?: any, direct?: { search?: any, playlists?: any, related?: any } }} [options]
     */
    constructor({ runner = ytdlp.runJson, relay = getRelay(), direct = {} } = {}) {
        super();
        this.base = new YtDlpBase(runner, relay);
        this.direct = {
            search: direct.search || searchVideosDirect,
            playlists: direct.playlists || searchPlaylistsDirect,
            related: direct.related || getRelatedMixDirect,
        };
        this.searches = new TTLCache({ ttlMs: 30 * 60_000, maxSize: 1000 });
        this.lastSearchError = null;
        this.lastSearchErrorAt = 0;
    }

    /**
     * Innertube-first flow shared by search() and getRelatedSongs(): a single
     * direct call with a short timeout, then yt-dlp takes over on error or no
     * usable entries (null tells the caller to fall back).
     */
    async directEntries(load, filter, describe) {
        try {
            const result = await load();
            const entries = (Array.isArray(result) ? result : []).filter(filter);
            if (entries.length > 0) return entries;
        } catch (error) {
            log.warn(`Innertube ${describe} failed, falling back to yt-dlp: ${error.message}`);
        }
        return null;
    }

    get run() {
        return this.base.run;
    }

    validate(url) {
        return parseYouTubeUrl(url) !== null;
    }

    async resolve(url, options = {}) {
        const parsed = parseYouTubeUrl(url);
        if (!parsed) throw new DisTubeError('NOT_SUPPORTED_URL');
        const guildId = guildIdOf(options);
        const proxy = ytdlp.proxyFor(guildId);

        if (parsed.type === 'playlist') {
            const info = await this.run(`https://www.youtube.com/playlist?list=${parsed.id}`, [
                '--flat-playlist', '--playlist-end', String(config.bot.maxPlaylistSize),
            ], { proxy });
            const songs = (info.entries || [])
                .filter((entry) => entry?.id && VIDEO_ID.test(entry.id) && entry.title !== '[Private video]' && entry.title !== '[Deleted video]')
                .map((entry) => new Song({ ...youtubeInfo(entry), plugin: this }, options));
            if (!songs.length) throw new DisTubeError('EMPTY_PLAYLIST');
            return new Playlist({
                source: 'youtube',
                songs,
                id: parsed.id,
                name: info.title || 'YouTube playlist',
                url: `https://www.youtube.com/playlist?list=${parsed.id}`,
                thumbnail: songs[0].thumbnail,
            }, options);
        }

        try {
            const info = await this.run(watchUrl(parsed.id), ['--no-playlist', '-f', AUDIO_FORMAT], { proxy });
            const song = new Song({ ...youtubeInfo(info), plugin: this }, options);
            this.base.rememberInfo(guildId, song.url, info);
            return song;
        } catch (error) {
            log.warn(`YouTube resolve failed for ${url}: ${error.message}`);
            throw error;
        }
    }

    /**
     * Used by DisTube for text queries and for Spotify tracks (which are played from YouTube).
     */
    async searchSong(query, options = {}) {
        const guildId = guildIdOf(options);
        let info;
        try {
            info = await this.searchInfo(query, guildId);
        } catch (error) {
            this.lastSearchError = error;
            this.lastSearchErrorAt = Date.now();
            if (isBotCheck(error)) {
                log.warn(`YouTube search challenged for "${query}", retrying once in 8s`);
                await sleep(8000);
                try {
                    info = await this.searchInfo(query, guildId);
                } catch (retryError) {
                    this.lastSearchError = retryError;
                    this.lastSearchErrorAt = Date.now();
                    log.warn(`YouTube search failed for "${query}": ${retryError.message}`);
                    throw retryError;
                }
            } else {
                log.warn(`YouTube search failed for "${query}": ${error.message}`);
                throw error;
            }
        }
        if (!info) return null;
        const song = new Song({ ...youtubeInfo(info), plugin: this }, options);
        this.base.rememberInfo(guildId, song.url, info);
        return song;
    }

    searchInfo(query, guildId, { priority = 'high', signal = undefined } = {}) {
        const proxy = ytdlp.proxyFor(guildId);
        return mediaInfo(this.searches, `${proxy || 'direct'}|${query.toLowerCase()}`, async () => {
            const result = await this.run(`ytsearch1:${query}`, ['-f', AUDIO_FORMAT], { proxy, priority, signal });
            const info = result?.entries ? result.entries.find(Boolean) : result;
            return info?.id ? info : null;
        }, signal);
    }

    /**
     * Several results for /search (metadata only, ultra-fast direct Innertube with yt-dlp fallback).
     */
    async search(query, limit = 5, guildId = null, fallback = null) {
        const direct = !fallback && await this.directEntries(
            () => this.direct.search(query, limit, { timeoutMs: INNERTUBE_TIMEOUT_MS }),
            (entry) => entry?.id && entry.url,
            `search for "${query}"`
        );
        if (direct) return direct.map(directSongInfo);

        const result = await this.run(`ytsearch${limit}:${query}`, ['--flat-playlist'], { proxy: ytdlp.proxyFor(guildId), ...fallback });
        return (result?.entries || []).filter((entry) => entry?.id && VIDEO_ID.test(entry.id)).map(youtubeInfo);
    }

    /**
     * Search public playlists on YouTube with Innertube-first flow and yt-dlp fallback.
     */
    async searchPlaylists(query, limit = 6, guildId = null, fallback = null) {
        const direct = !fallback && await this.directEntries(
            () => this.direct.playlists(query, limit, { timeoutMs: INNERTUBE_TIMEOUT_MS }),
            (entry) => entry?.id && entry.url,
            `playlist search for "${query}"`
        );
        if (direct) return direct;

        const args = fallback ? ['--flat-playlist', '--playlist-end', String(limit)] : ['--flat-playlist'];
        const result = await this.run(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAw%253D%253D`, args, { proxy: ytdlp.proxyFor(guildId), ...fallback });
        return (result?.entries || []).filter((entry) => entry?.id).slice(0, limit).map((entry) => ({
            id: entry.id,
            title: entry.title || 'Unknown Playlist',
            name: entry.title || 'Unknown Playlist',
            uploader: entry.uploader || entry.channel || 'YouTube',
            author: entry.uploader || entry.channel || 'YouTube',
            thumbnail: entry.thumbnails?.[0]?.url || entry.thumbnail || '',
            cover: entry.thumbnails?.[0]?.url || entry.thumbnail || '',
            trackCount: Number(entry.playlist_count || entry.n_entries || 0) || 0,
            url: `https://www.youtube.com/playlist?list=${entry.id}`,
            source: 'youtube',
        }));
    }

    async getStreamURL(song) {
        return this.base.streamUrl(song);
    }

    async prefetch(song, signal = undefined) {
        await this.base.streamInfo(song, { priority: 'low', signal });
    }

    async prefetchQuery(query, guildId, signal = undefined) {
        const info = await this.searchInfo(query, guildId, { priority: 'low', signal });
        if (info) this.base.rememberInfo(guildId, watchUrl(info.id), info);
    }

    async getRelatedSongs(song) {
        if (!VIDEO_ID.test(song?.id || '')) return [];
        const guildId = guildIdOf(song);

        const direct = await this.directEntries(
            () => this.direct.related(song.id, 15, { timeoutMs: INNERTUBE_TIMEOUT_MS }),
            (entry) => isPlayableRelated(entry, song.id),
            `related songs for video ${song.id}`
        );
        if (direct) {
            return direct.map((entry) => new Song(
                { ...directSongInfo(entry), plugin: this },
                { member: song.member, metadata: song.metadata }
            ));
        }

        const result = await this.run(`${watchUrl(song.id)}&list=RD${song.id}`, [
            '--flat-playlist', '--playlist-end', '15',
        ], { proxy: ytdlp.proxyFor(guildId), priority: 'low' });
        return (result?.entries || [])
            .filter((entry) => isPlayableRelated(entry, song.id))
            .map((entry) => new Song({ ...youtubeInfo(entry), plugin: this }, { member: song.member, metadata: song.metadata }));
    }
}

module.exports = {
    YouTubePlugin,
    GenericPlugin,
    RelayedDirectLinkPlugin,
    parseYouTubeUrl,
    youtubeInfo,
    splitYouTubeTitle,
    isLyricTitle,
    isLyricSong,
    streamTtl,
    relayStream,
    AUDIO_FORMAT,
};
