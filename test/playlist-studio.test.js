'use strict';

require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sharedPlaylist, members, register } = require('../src/api/v1/playlist-studio');

const token = randomUUID();
const viewer = '123456789012345678';
const author = '223456789012345678';
const guild = '323456789012345678';

function store(value) {
    const row = { owner_id: 'owner', item_key: 'playlist:ignite:1', payload: { kind: 'playlist', value } };
    return {
        from(name) { assert.equal(name, 'favorite_playlists'); return this; },
        select() { return this; },
        eq(path, key) { assert.equal(path, 'payload->value->share->>token'); assert.equal(key, token); return this; },
        limit() { return { data: [row] }; },
        auth: { admin: { getUserById: async () => ({ data: { user: { identities: [{ provider: 'discord', id: author }] } } }) } },
    };
}

test('shared playlist projects safe song data, rejects private, revoked and malformed links', async () => {
    const song = { id: 'a', artist: 'A', title: 'T', duration: 30, requestedBy: { id: author },
        source: 'youtube', url: 'https://www.youtube.com/watch?v=video000001', albumArt: 'https://invalid.example/log' };
    const list = { name: 'Uno', url: 'ignite:1', share: { mode: 'link', token }, tracks: [song] };
    const db = store(list);
    const out = await sharedPlaylist(db, null, token, viewer);
    assert.deepEqual(Object.keys(out).sort(), ['description', 'name', 'tracks']);
    assert.equal(out.tracks[0].requestedBy, undefined);
    assert.notEqual(out.tracks[0].albumArt, song.albumArt);
    song.url = 'javascript:void(0)';
    assert.equal(await sharedPlaylist(db, null, token, viewer), null);
    list.tracks = [];
    list.share = { mode: 'link', token: randomUUID() };
    assert.equal(await sharedPlaylist(db, null, token, viewer), null);
    delete list.share;
    assert.equal(await sharedPlaylist(db, null, token, viewer), null);
    assert.equal(await sharedPlaylist(null, null, 'bad', viewer), null);
});

test('server links verify both identities on each read and fail closed', async () => {
    const db = store({ name: 'Uno', url: 'ignite:1', tracks: [], share: { mode: 'server', token, guild } });
    let allow = true;
    const proxy = { run: async (id, op, args) => {
        assert.equal(id, guild);
        assert.equal(op, 'playlist.members');
        assert.deepEqual(args, { guildId: guild, ids: [author, viewer] });
        return { ok: true, data: allow };
    } };
    assert.equal((await sharedPlaylist(db, proxy, token, viewer)).name, 'Uno');
    allow = false;
    assert.equal(await sharedPlaylist(db, proxy, token, viewer), null);
    db.auth.admin.getUserById = async () => ({ error: 'offline' });
    assert.equal(await sharedPlaylist(db, null, token, viewer), null);
});

test('Discord membership bypasses stale cache and excludes pending members', async () => {
    const group = { members: { fetch: async ({ user, force }) => {
        assert.equal(force, true);
        return { id: user, pending: user === viewer, user: { bot: false } };
    } } };
    const music = { client: { guilds: { cache: new Map([[guild, group]]) } } };
    assert.equal(await members(music, { guildId: guild, ids: [author] }), true);
    assert.equal(await members(music, { guildId: guild, ids: [author, viewer] }), false);
    assert.equal(await members(music, { guildId: 'missing', ids: [author] }), false);
});

test('a generic proxy user header cannot access a shared playlist and mix ids are validated', async () => {
    const routes = {};
    const add = (path, fn) => { routes[path] = fn; };
    register({ get: add, post: add }, {});
    const res = { set() {}, status(code) { this.code = code; return this; }, type() { return this; }, json() {} };
    await routes['/playlists/shared']({ get: () => undefined, discordUserId: viewer }, res);
    assert.equal(res.code, 403);
    await routes['/playlists/mix/:videoId']({ params: { videoId: 'invalid' } }, res);
    assert.equal(res.code, 400);
});
