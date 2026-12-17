'use strict';

const { TTLCache } = require('../../../core/cache');
const { searchVideosDirect, searchPlaylistsDirect } = require('../../../music/innertube');
const { serializeTrack, serializePlaylist } = require('../../contracts');
const log = require('../../../core/logger').createLogger('api-ops');

// Same payload as the legacy /search route: 15 minutes per query+limit.
const searchVideosCache = new TTLCache({ ttlMs: 15 * 60_000, maxSize: 500 });
const searchPlaylistsCache = new TTLCache({ ttlMs: 15 * 60_000, maxSize: 500 });

async function search(music, { q = '', limit = 6 }) {
    const query = String(q).trim();
    const capped = Math.min(Math.max(Number(limit) || 6, 1), 15);
    if (query.length < 2 || query.length > 100 || /^https?:\/\//i.test(query)) {
        return { query, results: [] };
    }
    const cacheKey = `${capped}|${query.toLowerCase()}`;
    try {
        const results = await searchVideosCache.wrap(cacheKey, async () => {
            try {
                const direct = await searchVideosDirect(query, capped);
                if (direct && direct.length > 0) return direct;
            } catch (innertubeError) {
                log.debug(`Direct Innertube search failed, falling back to yt-dlp: ${innertubeError.message}`);
            }
            const searchResults = await music.youtube.search(query, capped);
            return searchResults.map((song) => serializeTrack(song)).filter(Boolean);
        });
        return { query, results };
    } catch (error) {
        log.warn(`Search error: ${error.message}`);
        return { query, results: [] };
    }
}
async function searchPlaylists(music, { q = '', limit = 6 }) {
    const query = String(q).trim();
    const capped = Math.min(Math.max(Number(limit) || 6, 1), 15);
    if (query.length < 2 || query.length > 100 || /^https?:\/\//i.test(query)) {
        return { query, results: [] };
    }
    const cacheKey = `${capped}|${query.toLowerCase()}`;
    try {
        const results = await searchPlaylistsCache.wrap(cacheKey, async () => {
            try {
                const direct = await searchPlaylistsDirect(query, capped);
                if (direct && direct.length > 0) return direct.map((pl) => serializePlaylist(pl)).filter(Boolean);
            } catch (innertubeError) {
                log.debug(`Direct Innertube playlist search failed, falling back to yt-dlp: ${innertubeError.message}`);
            }
            if (typeof music.youtube?.searchPlaylists === 'function') {
                const searchResults = await music.youtube.searchPlaylists(query, capped);
                return searchResults.map((pl) => serializePlaylist(pl)).filter(Boolean);
            }
            return [];
        });
        return { query, results };
    } catch (error) {
        log.warn(`Search playlists error: ${error.message}`);
        return { query, results: [] };
    }
}

module.exports = { search, searchPlaylists };
