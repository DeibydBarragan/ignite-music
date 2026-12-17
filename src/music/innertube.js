'use strict';

/**
 * Ultra-fast direct HTTP client for YouTube Innertube API.
 * Bypasses Python/yt-dlp spawn overhead to perform searches,
 * related tracks/mix resolution, and playlist browsing in ~300-800ms.
 */

const { RELATED_MIN_SECONDS, RELATED_MAX_SECONDS, parseDurationFromLabel, parseColonDuration } = require('./innertube-util');
const { postInnertube } = require('./innertube-http');
const { searchVideosDirect, searchPlaylistsDirect } = require('./innertube-search');

/**
 * 3. Recomendaciones de canciones / YouTube Mix (Punto B: Radio y Autoplay).
 */
async function getRelatedMixDirect(videoId, limit = 15, { timeoutMs = 3500 } = {}) {
    if (!videoId || typeof videoId !== 'string') return [];
    const cleanId = videoId.trim();

    const data = /** @type {any} */ (await postInnertube('next', { videoId: cleanId, playlistId: `RD${cleanId}` }, timeoutMs));
    const plItems = data?.contents?.twoColumnWatchNextResults?.playlist?.playlist?.contents || [];
    const related = [];
    const seen = new Set([cleanId]);

    // Intentar primero con la lista de YouTube Mix
    for (const item of plItems) {
        const v = item.playlistPanelVideoRenderer;
        if (!v || !v.videoId || seen.has(v.videoId)) continue;
        seen.add(v.videoId);

        const durationText = v.lengthText?.simpleText || '00:00';
        const durationSec = parseColonDuration(durationText);

        if (durationSec > 0 && (durationSec < RELATED_MIN_SECONDS || durationSec > RELATED_MAX_SECONDS)) continue;

        const title = v.title?.simpleText || v.title?.runs?.map((r) => r.text).join('') || 'Unknown Title';
        const channel = v.shortBylineText?.runs?.[0]?.text || 'YouTube';
        const thumbnail = `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;

        related.push({
            id: v.videoId,
            name: title,
            title,
            artist: channel,
            uploader: {
                name: channel,
                url: `https://www.youtube.com/watch?v=${v.videoId}`
            },
            albumArt: thumbnail,
            coverUrl: thumbnail,
            thumbnail,
            duration: durationSec,
            formattedDuration: durationText,
            source: 'youtube',
            url: `https://www.youtube.com/watch?v=${v.videoId}`,
            category: 'hits',
            isLive: false,
        });

        if (related.length >= limit) break;
    }

    return related;
}

/**
 * 3. Sincronización e Importación de Playlists de YouTube (Punto C).
 */
async function getPlaylistVideosDirect(playlistId, limit = 200, { timeoutMs = 5000 } = {}) {
    if (!playlistId || typeof playlistId !== 'string') return null;
    const cleanId = playlistId.trim().replace(/^VL/, '');

    const data = /** @type {any} */ (await postInnertube('browse', { browseId: `VL${cleanId}` }, timeoutMs));
    const plTitle = data?.metadata?.playlistMetadataRenderer?.title || 'YouTube Playlist';
    const rawItems = data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];

    const tracks = [];
    for (const item of rawItems) {
        if (item.lockupViewModel) {
            const v = item.lockupViewModel;
            const id = v.contentId;
            if (!id) continue;

            const title = v.metadata?.lockupMetadataViewModel?.title?.content || 'Unknown Title';
            const artist = v.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || 'YouTube';
            const label = v.rendererContext?.accessibilityContext?.label || '';
            const { duration, formatted } = parseDurationFromLabel(label);
            const thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

            tracks.push({
                id,
                name: title,
                title,
                artist,
                uploader: { name: artist },
                albumArt: thumbnail,
                coverUrl: thumbnail,
                thumbnail,
                duration,
                formattedDuration: formatted,
                source: 'youtube',
                url: `https://www.youtube.com/watch?v=${id}`,
                category: 'hits',
                isLive: false,
            });
        } else if (item.playlistVideoRenderer) {
            const v = item.playlistVideoRenderer;
            const id = v.videoId;
            if (!id) continue;

            const title = v.title?.runs?.map((r) => r.text).join('') || v.title?.simpleText || 'Unknown Title';
            const artist = v.shortBylineText?.runs?.[0]?.text || 'YouTube';
            const formatted = v.lengthText?.simpleText || '00:00';
            const duration = parseColonDuration(formatted);
            const thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

            tracks.push({
                id,
                name: title,
                title,
                artist,
                uploader: { name: artist },
                albumArt: thumbnail,
                coverUrl: thumbnail,
                thumbnail,
                duration,
                formattedDuration: formatted,
                source: 'youtube',
                url: `https://www.youtube.com/watch?v=${id}`,
                category: 'hits',
                isLive: false,
            });
        }

        if (tracks.length >= limit) break;
    }

    return {
        title: plTitle,
        tracks
    };
}

module.exports = {
    postInnertube,
    searchVideosDirect,
    searchPlaylistsDirect,
    getRelatedMixDirect,
    getPlaylistVideosDirect,
    RELATED_MIN_SECONDS,
    RELATED_MAX_SECONDS
};
