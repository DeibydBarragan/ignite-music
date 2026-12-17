'use strict';

const { innertube } = require('../../../config');
const { TTLCache } = require('../../../core/cache');
const { requestMusic, ARTISTS } = require('../../../music/ytmusic');
const { parseProfile, parseCollection, parseAlbum } = require('../../../music/ytmusic-pages');
const { resolvePresenting } = require('../../../music/ytmusic-presenting');
const { ApiError, serializePlaylist } = require('../../contracts');
const { createPager, providerError } = require('./search-pages');

function identify(row, input) {
    if (input.type === 'artists') return row.artistId;
    if (input.type === 'releases') return row.albumId;
    if (input.type === 'album') return row.disc + ':' + row.position;
    return row.id;
}

function missing(data) {
    if (!data?.microformat && !data?.alerts) throw new Error('Incomplete catalog response');
    throw new ApiError(404, 'CATALOG_NOT_FOUND', 'Catalog entry not found.');
}

function createCatalog({ request = requestMusic, search } = {}) {
    const profiles = new TTLCache({ ttlMs: 15 * 60000, maxSize: 150 });
    const presenting = new TTLCache({ ttlMs: 30 * 60000, maxSize: 300 });
    const key = id => JSON.stringify([innertube.gl, innertube.hl, id]);

    function profileFor(id) {
        return profiles.wrap(key(id), async () => {
            const data = await request('browse', { browseId: id }, 2500);
            return parseProfile(data, id) || missing(data);
        });
    }

    async function profile({ artistId }) {
        const { profile: result } = await profileFor(artistId);
        const match = presenting.get(key(artistId));
        return match === undefined ? result : { ...result, presenting: match };
    }

    async function playlist({ artistId }) {
        return presenting.wrap(key(artistId), async () => {
            const artist = await profileFor(artistId);
            const deadline = Date.now() + 4700;
            const browse = body => request('browse', body, Math.max(1, Math.min(2200, deadline - Date.now())));
            const result = await resolvePresenting(artist, browse, search);
            return result ? serializePlaylist(result) : null;
        });
    }

    async function load(_music, input, token, remaining, metadata) {
        const deadline = Date.now() + remaining;
        const send = (endpoint, body) => request(endpoint, body, Math.max(1, Math.min(3200, deadline - Date.now())));
        const continuation = token ? { continuation: token } : null;
        if (input.type === 'album') {
            const data = await send('browse', continuation || { browseId: input.albumId });
            return parseAlbum(data, input.albumId, metadata) || missing(data);
        }
        if (input.type === 'artists') {
            const data = await send('search', continuation || { query: input.q, params: ARTISTS });
            return parseCollection(data, input, !!token);
        }
        let params = continuation;
        if (!params) {
            const artist = await profileFor(input.artistId);
            const section = input.type === 'songs' ? 'songs' : input.kind === 'single_ep' ? 'singles' : 'albums';
            params = artist.links[section];
            if (!params) return { results: artist.profile[section]?.results || [], token: null };
        }
        const data = await send('browse', params);
        return parseCollection(data, input, !!token);
    }

    const pager = createPager({ load, identify });
    const collection = type => input => pager(null, { ...input, type });
    const methods = { profile, presenting: playlist, artists: collection('artists'), songs: collection('songs'),
        releases: collection('releases'), album: collection('album') };

    return async function catalog(_music, { action, ...input }) {
        try {
            return await methods[action](input);
        } catch (error) {
            if (error instanceof ApiError) throw error;
            if (error.status === 404 && action !== 'artists') {
                throw new ApiError(404, 'CATALOG_NOT_FOUND', 'Catalog entry not found.');
            }
            throw providerError(error);
        }
    };
}

module.exports = { createCatalog };
