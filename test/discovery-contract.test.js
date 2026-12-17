'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const Ajv = require('ajv/dist/2020');
const { params, query } = require('../src/api/middleware/discovery-params');
const { problem, serializePlaylist } = require('../src/api/contracts');
const { searchVideosDirect, searchPlaylistsDirect } = require('../src/music/innertube');
const examples = require('./fixtures/api-contract/discovery-pages.json');
const provider = require('./fixtures/innertube-discovery.json');

const spec = YAML.parse(fs.readFileSync(path.join(__dirname, '../openapi.yaml'), 'utf8'));
const { schemas } = spec.components;
const ajv = new Ajv({ strict: false, validateFormats: false });

function compile(schema) {
    return ajv.compile({ components: { schemas }, ...schema });
}

function responseSchema(operation) {
    return compile(operation.responses['200'].content['application/json'].schema);
}

test('discovery inputs keep paging opt-in and separate from provider URLs', () => {
    const first = { q: ' Luna ', paged: '1' };
    assert.deepEqual(query.search.parse(first), { q: 'Luna', paged: '1', type: 'video', limit: 12 });
    const next = { ...first, cursor: examples.first.nextCursor, limit: '15' };
    assert.equal(query.playlists.parse(next).limit, 15);
    assert.equal(query.search.parse({ ...next, type: 'playlist' }).type, 'playlist');
    assert.equal(query.albums.parse({}).kind, 'album');
    assert.equal(query.albums.parse({ kind: 'single_ep' }).kind, 'single_ep');
    assert.equal(query.artists.parse({ q: first.q }).q, 'Luna');
    for (const bad of [
        { paged: undefined }, { paged: '0' }, { type: 'artist' }, { q: ' ' }, { q: 'a' },
        { q: 'x'.repeat(101) }, { q: 'https://example.org' }, { limit: '0' }, { limit: '16' },
        { limit: '1.5' }, { limit: ['12'] }, { cursor: '' }, { cursor: 'x'.repeat(65) },
        { cursor: ['x'.repeat(22)] }, { cursor: 'https://example.org/next' }, { continuation: 'token' },
    ]) assert.equal(query.search.safeParse({ ...first, ...bad }).success, false, JSON.stringify(bad));
    assert.equal(query.albums.safeParse({ kind: 'video' }).success, false);
    assert.equal(query.artists.safeParse({ ...first }).success, false);
});

test('catalog identifiers and cursors match the OpenAPI parameter patterns', () => {
    for (const [name, key, schema, valid] of [
        ['ArtistId', 'artistId', params.artist, examples.profile.artist.artistId],
        ['AlbumId', 'albumId', params.album, examples.album.album.albumId],
        ['Cursor', 'cursor', query.page, examples.first.nextCursor],
    ]) {
        const validate = compile(spec.components.parameters[name].schema);
        for (const value of [valid, '../search', 'https://example.org/path', 'bad', 'X'.repeat(200)]) {
            assert.equal(validate(value), value === valid);
            assert.equal(schema.safeParse({ [key]: value }).success, value === valid);
        }
    }
});

test('active searches document both the opt-in page and the legacy response', () => {
    for (const route of ['search', 'search/playlists']) {
        const operation = spec.paths['/api/v1/' + route].get;
        const validate = responseSchema(operation);
        for (const name of ['Cursor', 'Paged']) {
            assert.ok(operation.parameters.some(p => p.$ref === '#/components/parameters/' + name));
        }
        for (const status of [400, 410, 429, 502, 504]) assert.ok(operation.responses[status]);
        assert.ok(validate(examples.playlists));
        assert.ok(validate(examples.end));
        assert.equal(validate(examples.first), route === 'search');
        assert.equal(validate({ ...examples.end, nextCursor: 'invalid' }), false);
    }
    for (const sample of [examples.first, examples.continuation, examples.end]) {
        assert.ok(compile(schemas.SongSearchPage)(sample));
    }
    assert.equal(compile(schemas.SongSearchPage)({ query: 'Luna', results: [] }), false);
});

test('artist operations validate examples, pagination and nullable responses', () => {
    const cases = {
        ArtistSearch: ['search/artists', examples.artists],
        ArtistProfile: ['artists/{artistId}', examples.profile, { artist: examples.profile.artist, presenting: null }],
        ArtistPresenting: ['artists/{artistId}/presenting', examples.playlists.results[0], null],
        ArtistSongs: ['artists/{artistId}/songs', examples.songs],
        ArtistAlbums: ['artists/{artistId}/albums', examples.albums],
        AlbumDetail: ['albums/{albumId}', examples.album],
    };
    for (const [name, [route, ...bodies]] of Object.entries(cases)) {
        const item = spec.paths['/api/v1/' + route];
        const validate = responseSchema(item.get);
        for (const body of bodies) {
            assert.ok(validate(body), name + ': ' + ajv.errorsText(validate.errors));
        }
        const inputs = item.get.parameters.map(p => spec.components.parameters[p.$ref.split('/').at(-1)]);
        assert.ok(inputs.every(Boolean));
        if (inputs.some(p => p.name === 'cursor')) {
            assert.ok(item.get.responses['410']);
            assert.equal(validate({ ...bodies[0], nextCursor: undefined }), false);
            assert.equal(validate({ ...bodies[0], nextCursor: 'https://example.org/cursor' }), false);
        }
        assert.equal(validate({}), false);
    }
});

test('paging rejects invalid result types, page overflow and lost track positions', () => {
    const validate = responseSchema(spec.paths['/api/v1/search'].get);
    assert.equal(validate(examples.artists), false);
    assert.equal(validate({ ...examples.first, results: Array(16).fill(examples.first.results[0]) }), false);
    assert.equal(responseSchema(spec.paths['/api/v1/search/playlists'].get)(examples.first), false);
    assert.equal(responseSchema(spec.paths['/api/v1/albums/{albumId}'].get)({
        ...examples.album, results: [{ ...examples.album.results[1], position: 0 }],
    }), false);
    const validProblem = compile(schemas.Problem);
    assert.ok(validProblem(examples.expired));
    assert.ok(validProblem(problem(502, 'PROVIDER_ERROR', 'Provider unavailable')));
    assert.equal(validate(examples.expired), false);
});

test('current YouTube parsers still satisfy both legacy HTTP contracts offline', async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json(provider.search));
    const videos = await searchVideosDirect('Luna', 1);
    const playlists = (await searchPlaylistsDirect('Luna', 1)).map(serializePlaylist);
    assert.equal(videos[0].id, examples.first.results[0].id);
    assert.equal(playlists[0].id, examples.playlists.results[0].id);
    for (const [route, results] of [['search', videos], ['search', playlists], ['search/playlists', playlists]]) {
        const validate = responseSchema(spec.paths['/api/v1/' + route].get);
        assert.ok(validate({ query: 'Luna', results }), ajv.errorsText(validate.errors));
        assert.equal(validate(results), false);
    }
});
