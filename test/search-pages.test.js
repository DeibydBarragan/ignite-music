'use strict';

require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPagedSearch } = require('../src/api/v1/ops/search-pages');
const { parseSearchPage } = require('../src/music/innertube-search');
const { YouTubePlugin } = require('../src/music/plugins');
const provider = require('./fixtures/innertube-discovery.json');

const input = { q: 'Luna', type: 'video', limit: 12 };
const ids = (start, count) => Array.from({ length: count }, (_, i) => ({ id: String(start + i) }));
const next = page => ({ ...input, cursor: page.nextCursor });
const unavailable = { status: 502, code: 'PROVIDER_ERROR' };

test('40 unique entries are delivered in order as 12/12/12/4 with one fetch per source page', async () => {
    const calls = [];
    const search = createPagedSearch({ load: async ({ token }) => {
        calls.push(token);
        if (!token) return { results: ids(0, 19), token: 'private-token' };
        if (token === 'private-token') return { results: ids(18, 20), token: 'last' };
        return { results: ids(38, 2), token: null };
    } });
    const [a, retryA] = await Promise.all([search({}, input), search({}, input)]);
    assert.deepEqual(a, retryA);
    assert.match(a.nextCursor, /^[A-Za-z0-9_-]{32}$/);
    assert.ok(!JSON.stringify(a).includes('private-token'));
    const [b, retryB] = await Promise.all([search({}, next(a)), search({}, next(a))]);
    assert.deepEqual(b, retryB);
    assert.deepEqual(b.results, ids(12, 12));
    const c = await search({}, next(b));
    assert.deepEqual(c.results, ids(24, 12));
    assert.equal(calls.length, 2, 'enough buffered results without a new request');
    const d = await search({}, next(c));
    assert.equal(d.nextCursor, null);
    assert.deepEqual([a, b, c, d].map(p => p.results.length), [12, 12, 12, 4]);
    assert.deepEqual([a, b, c, d].flatMap(p => p.results), ids(0, 40));
    assert.deepEqual(await search({}, next(a)), b);
    assert.deepEqual(calls, [null, 'private-token', 'last']);
});

test('buffered rows keep a cursor even without a provider continuation', async () => {
    const search = createPagedSearch({ load: async () => ({ results: ids(0, 25), token: null }) });
    const a = await search({}, input);
    const b = await search({}, next(a));
    const c = await search({}, next(b));
    assert.deepEqual(c, { query: input.q, results: ids(24, 1), nextCursor: null });
});

test('cursor scope, idle expiration, refresh and eviction', async () => {
    let clock = 0;
    const search = createPagedSearch({
        now: () => clock, capacity: 4,
        load: async () => ({ results: ids(0, 40), token: null }),
    });
    const a = await search({}, input);
    const request = next(a);
    for (const patch of [{ type: 'playlist' }, { q: 'Sol' }, { limit: 10 }]) {
        await assert.rejects(search({}, { ...request, ...patch }), { status: 400, code: 'INVALID_CURSOR' });
    }
    clock += 14 * 60000;
    const b = await search({}, { ...request, q: 'luna' });
    clock += 14 * 60000;
    assert.deepEqual((await search({}, request)).results, b.results);
    clock += 15 * 60000;
    await assert.rejects(search({}, request), { status: 410, code: 'CURSOR_EXPIRED' });
    const fresh = await search({}, input);
    assert.notEqual(fresh.nextCursor, a.nextCursor);
    for (const q of ['Sol', 'Cielo']) await search({}, { ...input, q });
    await assert.rejects(search({}, next(fresh)), { status: 410 });
});

test('stops repeated tokens and limits sparse continuations to two without progress', async () => {
    const calls = [];
    const search = createPagedSearch({ load: async ({ token }) => {
        calls.push(token);
        if (!token) return { results: [], token: 'one' };
        if (token === 'three') return { results: ids(1, 2), token: 'one' };
        return { results: [], token: token === 'one' ? 'two' : 'three' };
    } });
    const short = await search({}, input);
    assert.deepEqual(short.results, []);
    assert.ok(short.nextCursor);
    assert.deepEqual(calls, [null, 'one', 'two']);
    const end = await search({}, next(short));
    assert.deepEqual(end, { query: 'Luna', results: ids(1, 2), nextCursor: null });
    assert.equal(calls.length, 4);
});

test('retry after failed continuation preserves leftovers and never changes providers', async () => {
    let failure = true;
    let backups = 0;
    const music = { youtube: { search: async () => { backups++; return []; } } };
    const search = createPagedSearch({ load: async ({ token }) => {
        if (!token) return { results: ids(0, 17), token: 'second' };
        if (token === 'second') return { results: ids(17, 3), token: 'third' };
        if (failure) throw new Error('private failure');
        return { results: ids(20, 4), token: null };
    } });
    const first = await search(music, input);
    await assert.rejects(search(music, next(first)), unavailable);
    failure = false;
    assert.deepEqual((await search(music, next(first))).results, ids(12, 12));
    assert.equal(backups, 0);
});

test('separates provider errors, timeouts and throttling from a valid empty result', async () => {
    for (const [error, expected] of [
        [new Error('internal'), unavailable],
        [new DOMException('timeout', 'TimeoutError'), { status: 504, code: 'PROVIDER_TIMEOUT' }],
        [{ status: 429 }, { status: 429, code: 'PROVIDER_RATE_LIMIT' }],
    ]) {
        const search = createPagedSearch({ load: async () => { throw error; } });
        await assert.rejects(search({}, input), expected);
    }
    const search = createPagedSearch({ load: async () => ({ results: [], token: null }) });
    assert.deepEqual(await search({}, input), { query: 'Luna', results: [], nextCursor: null });
});

test('yt-dlp fallback runs only once on the initial request and never exposes a cursor', async () => {
    const calls = [];
    const plugin = new YouTubePlugin({
        relay: {},
        runner: async (url, args, opts) => {
            calls.push({ url, args, opts });
            return { entries: [{ id: 'abcdefghijk', title: 'Azul', uploader: 'Luna', duration: 15 }] };
        },
    });
    let direct = 0;
    plugin.directEntries = () => { direct++; return null; };
    const search = createPagedSearch({ load: async () => { throw new Error('offline'); } });
    for (const type of ['video', 'playlist']) {
        const page = await search({ youtube: plugin }, { ...input, type });
        assert.equal(page.results[0].title, 'Azul');
        assert.equal(page.nextCursor, null);
    }
    assert.equal(direct, 0);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'ytsearch12:Luna');
    assert.ok(calls[1].args.includes('--playlist-end'));
    assert.equal(calls[1].opts.timeoutMs, 3000);
});

test('only reads the main feed, ignores courses, ads and nested carousels', () => {
    const source = structuredClone(provider.search);
    const sections = source.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents;
    const nested = [{ videoRenderer: { videoId: 'ad' } }, { playlistRenderer: { playlistId: 'related' } }, sections[1]];
    sections[0].itemSectionRenderer.contents.push({ adSlotRenderer: { contents: nested } }, { shelfRenderer: { contents: nested } });
    const first = parseSearchPage(source, 'playlist');
    assert.deepEqual(first.results.map(row => row.id), ['RDCLdemo001']);
    assert.equal(first.token, 'synthetic-next');
    assert.deepEqual(parseSearchPage(source, 'video').results.map(row => row.id), ['video000001']);
    for (const field of ['onResponseReceivedCommands', 'onResponseReceivedActions', 'onResponseReceivedEndpoints']) {
        const other = { appendContinuationItemsAction: {
            targetId: 'related', continuationItems: [{ playlistRenderer: { playlistId: 'ignored' } }],
        } };
        const data = { [field]: [other, ...provider.continuation.onResponseReceivedCommands] };
        assert.deepEqual(parseSearchPage(data, 'playlist', true).results.map(row => row.id), ['PLdemo002']);
    }
    assert.throws(() => parseSearchPage({}, 'video', true), /Invalid YouTube/);
});

test('Presenting is fetched once, keeps the displaced item and is not repeated later', async t => {
    const list = id => ({ playlistRenderer: { playlistId: id, title: { simpleText: id } } });
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
        const { query, continuation } = JSON.parse(body);
        requests.push(query || continuation);
        if (query === 'Presenting Luna') return Response.json(provider.search);
        if (continuation) {
            const data = structuredClone(provider.continuation);
            data.onResponseReceivedCommands[0].appendContinuationItemsAction.continuationItems.push(list('RDCLdemo001'));
            return Response.json(data);
        }
        const data = structuredClone(provider.search);
        const sections = data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents;
        sections[0].itemSectionRenderer.contents = [list('PLone'), list('PLtwo'), list('PLthree')];
        return Response.json(data);
    });
    const search = createPagedSearch();
    const opts = { ...input, type: 'playlist', limit: 3 };
    const a = await search({}, opts);
    const b = await search({}, { ...opts, cursor: a.nextCursor });
    assert.deepEqual([...a.results, ...b.results].map(row => row.id), ['RDCLdemo001', 'PLone', 'PLtwo', 'PLthree', 'PLdemo002']);
    assert.deepEqual(requests, ['Luna', 'Presenting Luna', 'synthetic-next']);
    assert.equal(b.nextCursor, null);
});
