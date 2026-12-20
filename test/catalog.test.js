'use strict';

require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCatalog } = require('../src/api/v1/ops/catalog');
const { createPagedSearch } = require('../src/api/v1/ops/search-pages');
const { resolvePresenting, isCredited } = require('../src/music/ytmusic-presenting');
const { artist, release, credits } = require('./fixtures/innertube-discovery.json');

const artistId = 'UCabcdefghijklmnopqrstuv';
const other = 'UCabcdefghijklmnopqrstu0';
const albumId = 'MPREdemo0001';
const name = 'Luna de prueba';
const title = 'Presentando a ' + name;
const candidate = { id: 'RDCLdemo001', title, uploader: 'YouTube Music' };
const label = text => ({ runs: [{ text }] });
const profile = { artist: { artistId, name } };
const link = (browseId, type, params) => ({ browseEndpoint: {
    browseId, params, browseEndpointContextSupportedConfigs: {
        browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_' + type },
    },
} });
const by = (id, text = name) => ({ text, navigationEndpoint: link(id, 'ARTIST') });
const page = (...contents) => ({ contents: { singleColumnBrowseResultsRenderer: { tabs: [
    { tabRenderer: { content: { sectionListRenderer: { contents } } } },
] } } });
const bio = (...sections) => ({
    ...page(...sections), header: { musicImmersiveHeaderRenderer: { title: label(name) } },
});
const carousel = (text, contents, navigationEndpoint) => ({ musicCarouselShelfRenderer: {
    contents, header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text, navigationEndpoint }] } } },
} });
const more = continuation => ({ continuations: [{ nextContinuationData: { continuation } }] });
const item = credits.musicPlaylistShelfRenderer.contents[0];
function track(runs, extra = {}) {
    const row = structuredClone(item.musicResponsiveListItemRenderer);
    row.flexColumns[1].musicResponsiveListItemFlexColumnRenderer.text = { runs };
    return { musicResponsiveListItemRenderer: { ...row, ...extra } };
}
const duet = track([by(other, 'Invitado'), { text: ' & ' }, by(artistId)]);
const homonym = track([by(other)]);
const details = (contents, owner = 'YouTube Music') => page({
    musicResponsiveHeaderRenderer: {
        title: label(title), secondSubtitle: label('40 canciones'),
        facepile: { avatarStackViewModel: { text: { content: owner } } },
    },
}, { musicPlaylistShelfRenderer: { contents } });
const invoke = (catalog, action, options = {}) => catalog(null, { action, artistId, limit: 12, ...options });

test('artist search accepts only typed artists and uses private continuations without fetching profiles', async () => {
    const calls = [];
    const catalog = createCatalog({ request: async (endpoint, body) => {
        calls.push([endpoint, body]);
        if (body.continuation) return { continuationContents: { musicShelfContinuation: { contents: [
            artist, { musicTwoRowItemRenderer: { title: label(name), navigationEndpoint: link(other, 'ARTIST') } },
        ] } } };
        return page({ musicShelfRenderer: { contents: [release, artist, artist], ...more('private-token') } });
    } });
    const request = { action: 'artists', q: 'Luna', limit: 1 };
    const first = await catalog(null, request);
    assert.equal(first.results[0].artistId, artistId);
    assert.equal(first.query, 'Luna');
    assert.ok(first.nextCursor && !JSON.stringify(first).includes('private-token'));
    assert.equal(calls.length, 1);
    const second = await catalog(null, { ...request, cursor: first.nextCursor });
    assert.equal(second.results[0].artistId, other);
    assert.equal(second.nextCursor, null);
    assert.deepEqual(calls[1], ['search', { continuation: 'private-token' }]);
});

test('an empty search is distinct from a broken response, a missing resource and a provider outage', async () => {
    const empty = page({ itemSectionRenderer: { contents: [{ messageRenderer: { icon: { iconType: 'SEARCH' } } }] } });
    const request = async (_endpoint, body) => body.query === 'empty' ? empty : body.browseId ? { microformat: {} } : {};
    const catalog = createCatalog({ request });
    const search = q => catalog(null, { action: 'artists', q, limit: 12 });
    assert.deepEqual(await search('empty'), { query: 'empty', results: [], nextCursor: null });
    await assert.rejects(search('broken'), { status: 502 });
    await assert.rejects(invoke(catalog, 'profile'), { status: 404 });
    await assert.rejects(invoke(catalog, 'album', { albumId }), { status: 404 });
    const offline = createCatalog({ request: async () => { throw new Error('offline'); } });
    const general = createPagedSearch({ load: async () => ({ results: [{ id: 'video000001' }] }) });
    await assert.rejects(invoke(offline, 'profile'), { code: 'PROVIDER_ERROR' });
    assert.equal((await general({}, { type: 'video', limit: 12, q: name })).results[0].id, 'video000001');
});

test('partial profiles keep collaborations and never fabricate expansion links or extra requests', async () => {
    let calls = 0;
    const catalog = createCatalog({ request: async () => {
        calls++;
        return bio({ musicShelfRenderer: { contents: [duet] } }, carousel('Álbumes', [release, release]));
    } });
    const [data, songs] = await Promise.all([invoke(catalog, 'profile'), invoke(catalog, 'songs')]);
    assert.deepEqual(songs.results[0].artists.map(a => a.artistId), [other, artistId]);
    assert.equal(data.songs.canExpand, false);
    assert.equal(data.albums.canExpand, false);
    assert.equal(data.albums.results.length, 1);
    assert.equal(data.singles, undefined);
    assert.equal(songs.nextCursor, null);
    assert.equal(calls, 1);
});

test('artist discovery keeps typed related artists and separates latest releases from guest appearances', async () => {
    const person = id => ({ musicTwoRowItemRenderer: { title: label('Otra'), navigationEndpoint: link(id, 'ARTIST') } });
    const record = (id, type) => ({ musicTwoRowItemRenderer: {
        title: label('A'), subtitle: label(type + ' • 2025'), navigationEndpoint: link(id, 'ALBUM'),
    } });
    const catalog = createCatalog({ request: async () => bio(
        carousel('Puede que también te guste', [person(artistId), person(other), person(other), release]),
        carousel('Último lanzamiento', [record('MPREnuevo1', 'Single')]),
        carousel('Aparece en', [record('MPREguest1', 'Álbum'), person(other)]),
        carousel('Álbumes', [record('MPREalbum1', 'Álbum')]),
        carousel('Álbumes', [record('MPREalbum2', 'Álbum')]),
    ) });
    const data = await invoke(catalog, 'profile');
    assert.deepEqual(data.related.map(a => a.artistId), [other]);
    assert.equal(data.latest.kind, 'single_ep');
    assert.deepEqual(data.appearances.map(a => a.albumId), ['MPREguest1']);
    assert.equal(data.albums.results.length, 2);
});

test('shared discography identifiers preserve their filter, section boundaries and cursor scope', async () => {
    const calls = [];
    const discography = params => link('MPADdemo', 'ARTIST_DISCOGRAPHY', params);
    const catalog = createCatalog({ request: async (_endpoint, body) => {
        calls.push(body);
        if (body.browseId === artistId) return bio(
            carousel('Álbumes', [release], discography('albums-only')),
            carousel('Singles y EPs', [release], discography('singles-only')),
            { musicShelfRenderer: { contents: [item], bottomEndpoint: link('VLdemo', 'PLAYLIST', 'songs-only') } },
        );
        if (body.params === 'songs-only') return page({ musicPlaylistShelfRenderer: { contents: [duet] } });
        const second = { musicTwoRowItemRenderer: { title: label('B'), navigationEndpoint: link('MPREdemo0002', 'ALBUM') } };
        return page({ gridRenderer: { items: [release, release, second] } });
    } });
    const data = await invoke(catalog, 'profile');
    assert.equal(data.singles.canExpand, true);
    assert.ok(!JSON.stringify(data).includes('only'));
    const albums = await invoke(catalog, 'releases', { limit: 1, kind: 'album' });
    const cursor = albums.nextCursor;
    for (const override of [{ kind: 'single_ep' }, { artistId: other }]) {
        await assert.rejects(invoke(catalog, 'releases', { limit: 1, kind: 'album', cursor, ...override }),
            { code: 'INVALID_CURSOR' });
    }
    const next = await invoke(catalog, 'releases', { limit: 1, kind: 'album', cursor });
    assert.equal(next.results[0].albumId, 'MPREdemo0002');
    assert.equal(next.nextCursor, null);
    const singles = await invoke(catalog, 'releases', { kind: 'single_ep' });
    assert.equal(singles.results[0].kind, 'single_ep');
    assert.equal((await invoke(catalog, 'songs')).results[0].artists.length, 2);
    assert.deepEqual(calls.slice(1).map(c => c.params), ['albums-only', 'singles-only', 'songs-only']);
});

test('album pages retain disc order, repeated videos, blocked rows and credits across continuations', async () => {
    const blocked = track([by(artistId)], { index: label('2'), isPlayable: false });
    const one = track([by(artistId)], { index: label('1') });
    const two = track([], { index: label('1'), discNumber: 2 });
    const catalog = createCatalog({ request: async (_, body) => body.continuation ? {
        onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [blocked, two] } }],
    } : page({ musicResponsiveHeaderRenderer: {
        title: label('Órbita'), subtitle: label('Álbum • 2024'), straplineTextOne: { runs: [by(artistId)] },
    } }, { musicShelfRenderer: { contents: [one, one, blocked], ...more('more') } }) });
    const input = { action: 'album', albumId, limit: 2 };
    const first = await catalog(null, input);
    assert.equal(first.album.year, 2024);
    assert.equal(first.results[1].song, null);
    assert.equal(first.results[1].title, 'Azul');
    const second = await catalog(null, { ...input, cursor: first.nextCursor });
    assert.deepEqual(second.album, first.album);
    assert.deepEqual(second.results.map(r => [r.disc, r.position, r.song.id]), [[2, 1, 'video000001']]);
    assert.deepEqual(second.results[0].artists, first.album.artists);
    assert.equal(second.nextCursor, null);
});

test('Presenting uses artist IDs on the first five verifiable rows and requires unanimity for short lists', () => {
    assert.ok(isCredited([duet, homonym, item, item, item], artistId));
    assert.ok(!isCredited([homonym, homonym, item, item, item, item], artistId));
    assert.ok(!isCredited([item, item, item, homonym], artistId));
    assert.ok(isCredited([item, track([]), duet, item], artistId));
    assert.ok(!isCredited([item, duet], artistId));
});

test('a verified profile reference avoids all searches and is cached separately from the profile', async () => {
    const calls = [];
    const catalog = createCatalog({
        search: () => assert.fail('unnecessary search'),
        request: async (_, body) => {
            calls.push(body.browseId);
            if (body.browseId !== artistId) return details([duet, item, item]);
            return bio(carousel('Playlists', [{ musicTwoRowItemRenderer: {
                title: label(title), navigationEndpoint: link('VL' + candidate.id, 'PLAYLIST'),
            } }]));
        },
    });
    assert.equal((await invoke(catalog, 'profile')).presenting, undefined);
    const match = await invoke(catalog, 'presenting');
    assert.equal(match.id, candidate.id);
    assert.equal(match.trackCount, 40);
    assert.deepEqual((await invoke(catalog, 'profile')).presenting, match);
    assert.deepEqual(calls, [artistId, 'VL' + candidate.id]);
});

test('editorial lookup rejects fans, ambiguous matches, homonyms and titles with extra words', async () => {
    const artistData = { profile, candidates: [] };
    const ok = details([item, duet, item]);
    const lookup = (rows, data) => resolvePresenting(artistData, async () => data, async () => ({ results: rows }));
    assert.equal(await lookup([candidate], details([homonym, homonym, homonym])), null);
    assert.equal(await lookup([candidate], details([item, item, item], 'Fans')), null);
    assert.equal(await lookup([{ ...candidate, id: 'PLdemo001' }], ok), null);
    assert.equal(await lookup([{ ...candidate, title: title + ' Remix' }], ok), null);
    assert.equal(await lookup([candidate, { ...candidate, id: 'RDCLdemo002' }], ok), null);
    assert.equal((await lookup([candidate], ok)).id, candidate.id);
});

test('temporary Presenting failures are retryable while confirmed absence is cached', async () => {
    const queries = [];
    let offline = true;
    const catalog = createCatalog({
        request: async () => bio({ musicShelfRenderer: { contents: [item] } }),
        search: async ({ q }) => {
            queries.push(q);
            if (offline) throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
            return { results: [] };
        },
    });
    await assert.rejects(invoke(catalog, 'presenting'), { status: 504 });
    assert.equal((await invoke(catalog, 'profile')).presenting, undefined);
    assert.equal((await invoke(catalog, 'songs')).results.length, 1);
    offline = false;
    assert.equal(await invoke(catalog, 'presenting'), null);
    assert.equal(await invoke(catalog, 'presenting'), null);
    assert.equal((await invoke(catalog, 'profile')).presenting, null);
    assert.deepEqual(queries, [...Array(2)].flatMap(() => ['Presenting ', 'Presentando a ', 'Presentamos a '].map(p => p + name)));
});
