'use strict';

const {
    text, image, endpoint, pageType, yearOf, credits, artistCard, playlistCard, releaseCard, track, albumTracks,
} = require('./ytmusic-items');

function sections(data) {
    const root = data.contents?.tabbedSearchResultsRenderer || data.contents?.singleColumnBrowseResultsRenderer
        || data.contents?.twoColumnBrowseResultsRenderer;
    const tabs = root?.tabs || [];
    const tab = tabs.find(item => item.tabRenderer?.selected) || tabs[0];
    const main = tab?.tabRenderer?.content?.sectionListRenderer?.contents || [];
    const secondary = root?.secondaryContents?.sectionListRenderer?.contents || [];
    return [...main, ...secondary];
}

function header(data) {
    return data.header?.musicDetailHeaderRenderer
        || sections(data).find(item => item.musicResponsiveHeaderRenderer)?.musicResponsiveHeaderRenderer;
}

function continuation(shelf, items) {
    return shelf?.continuations?.[0]?.nextContinuationData?.continuation
        || items.find(item => item.continuationItemRenderer)?.continuationItemRenderer
            ?.continuationEndpoint?.continuationCommand?.token || null;
}

function list(data, type, continued = false) {
    const renderers = {
        artists: ['musicShelfRenderer'],
        releases: ['gridRenderer'],
        songs: ['musicPlaylistShelfRenderer', 'musicShelfRenderer'],
        album: ['musicShelfRenderer', 'musicPlaylistShelfRenderer'],
    }[type];
    let shelf;
    if (continued) {
        const c = data.continuationContents;
        shelf = c?.musicShelfContinuation || c?.musicPlaylistShelfContinuation || c?.gridContinuation;
        const actions = data.onResponseReceivedActions || data.onResponseReceivedCommands || [];
        const action = actions.find(item => item.appendContinuationItemsAction)?.appendContinuationItemsAction;
        if (!shelf && action) shelf = { contents: action.continuationItems };
    } else {
        const rows = sections(data);
        for (const key of renderers) {
            shelf = rows.find(item => item[key])?.[key];
            if (shelf) break;
        }
        if (!shelf && type === 'artists' && rows.some(row => row.messageRenderer?.icon?.iconType === 'SEARCH'
            || row.itemSectionRenderer?.contents?.some(item => item.messageRenderer?.icon?.iconType === 'SEARCH'))) {
            return { items: [], token: null };
        }
    }
    const items = shelf?.contents || shelf?.items;
    if (!Array.isArray(items)) throw new Error('Missing music collection');
    return { items, token: continuation(shelf, items) };
}

function songs(items) {
    return items.flatMap(item => {
        const row = item.musicResponsiveListItemRenderer;
        const song = row && track(row).song;
        return song ? [song] : [];
    });
}

function more(ref, type) {
    if (!/^[\w-]{3,180}$/.test(ref?.browseId || '')) return undefined;
    if (pageType(ref) !== 'MUSIC_PAGE_TYPE_' + type) return undefined;
    return { browseId: ref.browseId, params: ref.params };
}

function releaseKind(label, ref) {
    if (/^(singles?|sencillos?|ep|simples?|singoli|compactos?)\b/i.test(label)) return 'single_ep';
    if (/^(álbum|album|alben|discos?)/i.test(label)) return 'album';
    // The two discography links share a browseId, but use distinct filters.
    if (ref?.params?.startsWith('ggMIegYIAhoCAQI')) return 'single_ep';
    if (ref?.params?.startsWith('ggMIegYIARoCAQI')) return 'album';
    return undefined;
}

function parseProfile(data, artistId) {
    const h = data.header?.musicImmersiveHeaderRenderer || data.header?.musicVisualHeaderRenderer;
    const name = text(h?.title);
    if (!name) return null;
    const artist = { artistId, name, image: image(h), subtitle: text(h.monthlyListenerCount) || undefined };
    const profile = { artist, description: text(h.description) || undefined };
    const links = {};
    const candidates = [];
    const related = new Map();
    const appearances = new Map();
    for (const item of sections(data)) {
        const shelf = item.musicShelfRenderer;
        if (shelf && !profile.songs) {
            const results = songs(shelf.contents || []);
            links.songs = more(shelf.bottomEndpoint?.browseEndpoint || endpoint(shelf.title?.runs?.[0]), 'PLAYLIST');
            if (results.length || links.songs) profile.songs = { results, canExpand: !!links.songs };
        }
        const carousel = item.musicCarouselShelfRenderer;
        if (!carousel) continue;
        const heading = carousel.header?.musicCarouselShelfBasicHeaderRenderer;
        const ref = endpoint(heading?.title?.runs?.[0]) || endpoint(heading?.moreContentButton?.buttonRenderer);
        const label = text(heading?.title);
        const kind = releaseKind(label, ref);
        const rows = carousel.contents || [];
        if (!kind) {
            if (/^(?:fans (?:also|might)|you (?:may|might) also like|related artists|artistas (?:similares|relacionados)|puede que también te guste|también te puede gustar|a los fans|los fans de|também pode gostar)/i.test(label)) {
                for (const row of rows) {
                    const card = artistCard(row);
                    if (card && card.artistId !== artistId) related.set(card.artistId, card);
                }
            }
            const latest = /^(?:latest release|new release|último lanzamiento|lanzamiento más reciente|nuevo lanzamiento)/i.test(label);
            const guest = /^(?:appears on|featured on|aparece en|colaboraciones|participaciones|destacado en)/i.test(label);
            if (latest || guest) {
                for (const row of rows) {
                    const type = releaseKind(text(row.musicTwoRowItemRenderer?.subtitle), null);
                    const card = type && releaseCard(row, type);
                    if (card && latest && !profile.latest) profile.latest = card;
                    if (card && guest) appearances.set(card.albumId, card);
                }
            }
            candidates.push(...rows.map(playlistCard).filter(Boolean));
            continue;
        }
        const field = kind === 'album' ? 'albums' : 'singles';
        const unique = new Map((profile[field]?.results || []).map(card => [card.albumId, card]));
        for (const row of rows) {
            const card = releaseCard(row, kind);
            if (card) unique.set(card.albumId, card);
        }
        links[field] ||= more(ref, 'ARTIST_DISCOGRAPHY');
        if (unique.size || links[field]) profile[field] = { results: [...unique.values()], canExpand: !!links[field] };
    }
    if (related.size) profile.related = [...related.values()];
    if (appearances.size) profile.appearances = [...appearances.values()];
    return { profile, links, candidates };
}

function parseAlbum(data, albumId, previous) {
    let album = previous?.album;
    if (!album) {
        const h = header(data);
        const title = text(h?.title);
        if (!title) return null;
        const subtitle = text(h.subtitle);
        const kind = releaseKind(subtitle, null);
        if (!kind) throw new Error('Unknown release type');
        album = {
            albumId, title, kind, artists: credits(h.straplineTextOne || h.subtitle),
            cover: image(h), year: yearOf(h.subtitle),
        };
    }
    const { items, token } = list(data, 'album', !!previous);
    const { results, last } = albumTracks(items, album, previous?.last);
    return { results, token, metadata: { album, last } };
}

function parseCollection(data, input, continued) {
    const { items, token } = list(data, input.type, continued);
    let results;
    if (input.type === 'artists') results = items.map(artistCard).filter(Boolean);
    else if (input.type === 'releases') results = items.map(row => releaseCard(row, input.kind)).filter(Boolean);
    else results = songs(items);
    return { results, token };
}

module.exports = { header, list, parseProfile, parseCollection, parseAlbum };
