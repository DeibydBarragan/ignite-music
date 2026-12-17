'use strict';

const { postInnertube } = require('./innertube-http');
const { parseColonDuration } = require('./innertube-util');

const PLAYLIST_FILTER = 'EgIQAw%3D%3D';

function videoCard(v) {
    if (!v?.videoId) return null;
    const id = v.videoId;
    const title = v.title?.runs?.map((r) => r.text).join('') || v.title?.simpleText || 'Unknown Title';
    const channel = v.ownerText?.runs?.[0]?.text || v.shortBylineText?.runs?.[0]?.text || 'YouTube';
    const isLive = Boolean(
        v.badges?.some((b) => b.metadataBadgeRenderer?.style === 'BADGE_STYLE_TYPE_LIVE_NOW') ||
        v.thumbnailOverlays?.some((o) => o.thumbnailOverlayTimeStatusRenderer?.style === 'LIVE')
    );

    const durationText = v.lengthText?.simpleText || (isLive ? 'EN VIVO' : '00:00');
    const durationSec = isLive ? 0 : parseColonDuration(durationText);
    const thumbnail = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

    return {
        id,
        name: title,
        title,
        artist: channel,
        uploader: {
            name: channel,
            url: `https://www.youtube.com/watch?v=${id}`
        },
        albumArt: thumbnail,
        coverUrl: thumbnail,
        thumbnail,
        duration: durationSec,
        formattedDuration: isLive ? 'EN VIVO' : durationText,
        source: 'youtube',
        url: `https://www.youtube.com/watch?v=${id}`,
        category: 'hits',
        isLive,
    };
}

function playlistCard(item, legacy) {
    const p = item.lockupViewModel;
    const old = item.playlistRenderer;
    const id = p?.contentId || old?.playlistId;
    if (!id) return null;
    if (p && p.contentType !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') {
        // A course can also have a PL prefix. Only infer a missing type.
        if ((!legacy && p.contentType) || !/^(PL|RDCL|VL)/.test(id)) return null;
    }

    const metadata = p?.metadata?.lockupMetadataViewModel;
    const image = p?.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel;
    const title = metadata?.title?.content || old?.title?.simpleText || old?.title?.runs?.[0]?.text || 'Unknown Playlist';
    const uploader = metadata?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content
        || old?.shortBylineText?.runs?.[0]?.text || 'YouTube';
    const thumbnail = image?.image?.sources?.[0]?.url || old?.thumbnails?.[0]?.thumbnails?.[0]?.url
        || old?.thumbnailRenderer?.playlistVideoThumbnailRenderer?.thumbnail?.thumbnails?.[0]?.url
        || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const badge = image?.overlays?.[0]?.thumbnailOverlayBadgeViewModel?.thumbnailBadges?.[0]?.thumbnailBadgeViewModel?.text;
    return {
        id, title, name: title, uploader, author: uploader, thumbnail, cover: thumbnail,
        trackCount: parseInt(String(badge || old?.videoCount || '').replace(/\D/g, ''), 10) || 0,
        url: `https://www.youtube.com/playlist?list=${id}`,
        source: 'youtube',
    };
}

function continuationSections(data) {
    for (const commands of [data?.onResponseReceivedCommands, data?.onResponseReceivedActions, data?.onResponseReceivedEndpoints]) {
        if (!Array.isArray(commands)) continue;
        const sections = [];
        let found = false;
        for (const command of commands) {
            const action = command.appendContinuationItemsAction || command.reloadContinuationItemsCommand;
            if (!action || (action.targetId && action.targetId !== 'search-feed')) continue;
            if (!Array.isArray(action.continuationItems)) continue;
            found = true;
            sections.push(...action.continuationItems);
        }
        if (found) return sections;
    }
    return data?.continuationContents?.sectionListContinuation?.contents;
}

// Do not recursively collect IDs or tokens from ads, shelves or related cards.
function parseSearchPage(data, type, continued = false, legacy = false) {
    const sections = continued ? continuationSections(data)
        : data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents;
    if (!Array.isArray(sections) && !legacy) throw new Error('Invalid YouTube search response');
    const results = [];
    let token = null;
    for (const section of sections || []) {
        for (const item of section.itemSectionRenderer?.contents || [section]) {
            const command = item.continuationItemRenderer?.continuationEndpoint?.continuationCommand;
            if (typeof command?.token === 'string' && command.token) token = command.token;
            const result = type === 'playlist' ? playlistCard(item, legacy) : videoCard(item.videoRenderer);
            if (result) results.push(result);
        }
    }
    return { results, token };
}

// Keep the existing general-search ranking. Profile verification is separate.
function prioritizePresenting(regular, presList, cleanArtist) {
    const artistLower = cleanArtist.toLowerCase();
    const isPresentingTitle = (t) => /^(presenting|presentamos a|presentando a)\b/i.test(t);
    let presentingMatch = presList.find((p) =>
        (p.uploader === 'YouTube Music' || p.id.startsWith('RDCL')) &&
        p.title.toLowerCase().includes(artistLower) &&
        isPresentingTitle(p.title)
    );
    if (!presentingMatch) {
        presentingMatch = presList.find((p) =>
            (p.uploader === 'YouTube Music' || p.id.startsWith('RDCL')) &&
            p.title.toLowerCase().includes(artistLower)
        );
    }
    if (!presentingMatch) {
        presentingMatch = presList.find((p) =>
            isPresentingTitle(p.title) &&
            p.title.toLowerCase().includes(artistLower)
        );
    }
    if (!presentingMatch) {
        presentingMatch = regular.find((p) =>
            (p.uploader === 'YouTube Music' || p.id.startsWith('RDCL')) &&
            p.title.toLowerCase().includes(artistLower) &&
            isPresentingTitle(p.title)
        );
    }
    let finalPlaylists = [...regular];
    if (presentingMatch) {
        finalPlaylists = [presentingMatch, ...regular.filter((p) => p.id !== presentingMatch.id)];
    }
    return finalPlaylists;
}

async function searchBatch({ q, type, token = null, timeoutMs = 3500 }, legacy = false) {
    const request = body => postInnertube('search', body, timeoutMs);
    if (token) return parseSearchPage(await request({ continuation: token }), type, true);
    if (type !== 'playlist') return parseSearchPage(await request({ query: q }), type, false, legacy);

    const cleanArtist = q.replace(/^(this\s+is|presenting|presentamos\s+a|presentando\s+a)\s+/i, '').trim();
    const explicit = /^(presenting|presentamos a|presentando a)\b/i.test(q);
    const playlists = query => request({ query, params: PLAYLIST_FILTER });
    const main = playlists(q);
    const extra = !explicit && cleanArtist.length >= 2
        ? playlists(`Presenting ${cleanArtist}`).then(data => parseSearchPage(data, type, false, legacy).results).catch(() => [])
        : [];
    const [data, candidates] = await Promise.all([legacy ? main.catch(() => null) : main, extra]);
    const page = parseSearchPage(data, type, false, legacy);
    page.results = prioritizePresenting(page.results, candidates, cleanArtist);
    return page;
}

async function direct(type, query, limit = 6, { timeoutMs = 3500 } = {}) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    const page = await searchBatch({ type, q, timeoutMs }, true);
    return page.results.slice(0, limit);
}

module.exports = {
    searchBatch,
    parseSearchPage,
    searchVideosDirect: (query, limit, options) => direct('video', query, limit, options),
    searchPlaylistsDirect: (query, limit, options) => direct('playlist', query, limit, options),
};
