'use strict';

const { parseColonDuration } = require('./innertube-util');

const text = value => (value?.runs?.map(run => run.text).join('') || value?.simpleText || '').trim();
const column = (row, index) => row.flexColumns?.[index]?.musicResponsiveListItemFlexColumnRenderer?.text;
const endpoint = item => item?.navigationEndpoint?.browseEndpoint;
const pageType = ref => ref?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType;
const yearOf = value => Number(text(value).match(/\b[12]\d{3}\b/)?.[0]) || undefined;
const isArtist = ref => pageType(ref) === 'MUSIC_PAGE_TYPE_ARTIST' && /^UC[\w-]{22}$/.test(ref.browseId);
const isAlbum = ref => pageType(ref) === 'MUSIC_PAGE_TYPE_ALBUM' && /^MPRE[\w-]{4,124}$/.test(ref.browseId);

function image(item) {
    const thumb = item?.thumbnail || item?.thumbnailRenderer;
    const list = thumb?.musicThumbnailRenderer?.thumbnail?.thumbnails
        || thumb?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails || [];
    const url = list.at(-1)?.url;
    return /^https:\/\/[^\s]+$/.test(url) && URL.canParse(url) ? url : undefined;
}

function credits(value) {
    const artists = new Map();
    for (const run of value?.runs || []) {
        const ref = endpoint(run);
        const name = run.text?.trim();
        if (name && isArtist(ref)) artists.set(ref.browseId, { artistId: ref.browseId, name });
    }
    return [...artists.values()];
}

function artistCard(item) {
    const row = item.musicResponsiveListItemRenderer || item.musicTwoRowItemRenderer;
    if (!row) return null;
    const title = row.title || column(row, 0);
    const ref = endpoint(row) || endpoint(title?.runs?.[0]);
    const name = text(title);
    if (!isArtist(ref) || !name) return null;
    return {
        artistId: ref.browseId, name, image: image(row),
        subtitle: text(row.subtitle || column(row, 1)) || undefined,
    };
}

function releaseCard(item, kind) {
    const row = item.musicTwoRowItemRenderer;
    const ref = endpoint(row) || endpoint(row?.title?.runs?.[0]);
    if (!isAlbum(ref) || !text(row.title)) return null;
    return {
        albumId: ref.browseId, title: text(row.title), kind,
        year: yearOf(row.subtitle), cover: image(row), artists: credits(row.subtitle),
    };
}

function playlistCard(item) {
    const row = item.musicTwoRowItemRenderer;
    const ref = endpoint(row) || endpoint(row?.title?.runs?.[0]);
    if (pageType(ref) !== 'MUSIC_PAGE_TYPE_PLAYLIST' || !/^VLRDCL[\w-]+$/.test(ref.browseId)) return null;
    return { id: ref.browseId.slice(2), title: text(row.title), thumbnail: image(row) };
}

function track(row, album) {
    const titleField = column(row, 0);
    const title = text(titleField);
    const artistField = column(row, 1);
    const linked = credits(artistField);
    // Only inherit album credits when the track has no artist text at all.
    const artists = text(artistField) ? linked : album?.artists || [];
    const artist = text(artistField) || artists.map(a => a.name).join(', ');
    const id = row.playlistItemData?.videoId || titleField?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
    const hidden = row.musicItemRendererDisplayPolicy === 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT'
        || row.isPlayable === false || row.unplayableText || row.playabilityStatus?.status === 'UNPLAYABLE';
    let song = null;
    if (!hidden && title && artist && typeof id === 'string' && /^[\w-]{11}$/.test(id)) {
        const formatted = text(row.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text);
        song = {
            id, title, artist, artists, source: 'youtube', category: 'hits',
            albumArt: image(row) || album?.cover || 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
            url: 'https://www.youtube.com/watch?v=' + id,
            duration: Math.max(0, parseColonDuration(formatted)), formattedDuration: formatted || undefined,
        };
    }
    return { title, artists, song };
}

function albumTracks(items, album, previous = { disc: 1, position: 0 }) {
    const results = [];
    let { disc, position } = previous;
    for (const item of items) {
        const row = item.musicResponsiveListItemRenderer;
        if (!row) continue;
        const index = Number(text(row.index));
        const number = Number(row.discNumber);
        if (Number.isSafeInteger(number) && number > 0 && number !== disc) {
            disc = number;
            position = 0;
        }
        position = Number.isSafeInteger(index) && index > 0 ? index : position + 1;
        const entry = track(row, album);
        if (entry.title) results.push({ disc, position, ...entry });
    }
    return { results, last: { disc, position } };
}

module.exports = {
    text, image, credits, column, endpoint, pageType, yearOf,
    artistCard, releaseCard, playlistCard, track, albumTracks,
};
