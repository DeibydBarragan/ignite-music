'use strict';

require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveAlbum } = require('../src/api/v1/ops/album-playback');
const player = require('../src/api/v1/ops/player');
const { play } = require('../src/music/playback');
const { bot } = require('../src/config');

const query = 'https://music.youtube.com/browse/MPREdemo0001';
const song = (id) => ({ song: {
    id, title: 'Test', artist: 'Luna', duration: 123,
    url: 'https://www.youtube.com/watch?v=' + id, albumArt: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg',
} });
const first = song('video000001');
const second = song('video000002');

function setup() {
    const calls = [];
    const manager = {
        youtube: {},
        state: () => ({}),
        getQueue: () => manager.queue,
        apiOps: { run: async (op, input) => {
            calls.push([op, input.cursor]);
            return {
                album: { title: 'Azul' },
                results: input.cursor ? [second, first] : [first, { song: null }],
                nextCursor: input.cursor ? null : 'another',
            };
        } },
        distube: {
            voices: { get: () => ({ channel: { id: 'voice' }, connection: { state: { status: 'ready' } } }) },
            play: async (_channel, playlist) => {
                calls.push(['play', playlist.songs.map(s => s.id)]);
                manager.queue = { songs: playlist.songs, skip: async () => calls.push(['skip']) };
            },
        },
        withPlayLock: async (guild, task) => {
            calls.push(['lock', guild]);
            return task();
        },
    };
    return { manager, calls };
}

const opts = { voiceChannel: { id: 'voice', guild: { id: 'guild' } }, query, skip: true };

test('the play operation checks voice before reading an album and reports unavailable tracks', async () => {
    const { manager, calls } = setup();
    const userId = '123456789012345678';
    const member = { id: userId, voice: { channel: null } };
    const guild = { id: 'guild', members: { cache: new Map([[userId, member]]) } };
    manager.client = { guilds: { cache: new Map([['guild', guild]]) } };
    manager.distube.getQueue = manager.getQueue;
    manager.play = options => play(manager, options);
    const payload = { guildId: guild.id, query, userId };
    await assert.rejects(player.play(manager, payload), { code: 'NOT_IN_VOICE' });
    assert.deepEqual(calls, []);
    member.voice.channel = opts.voiceChannel;
    const result = await player.play(manager, payload);
    assert.deepEqual(result.playlist, { name: 'Azul', count: 3, truncated: false, omitted: 1 });
    assert.equal(result.song.id, 'video000001');
    assert.equal(manager.queue.songs[1].metadata.requesterId, userId);
});

test('a full album resolves all pages before a single locked play and never skips its first track on an empty queue', async () => {
    const { manager, calls } = setup();
    const { playlist, omitted } = await resolveAlbum(manager, query);
    assert.equal(omitted, 1);
    assert.equal(playlist.songs[0].plugin, manager.youtube);
    await play(manager, { ...opts, albumPlaylist: playlist });
    assert.deepEqual(calls, [
        ['discovery.catalog', undefined], ['discovery.catalog', 'another'], ['lock', 'guild'],
        ['play', ['video000001', 'video000002', 'video000001']],
    ]);
});

test('album capacity is checked again under lock without partially adding tracks', async () => {
    const { manager, calls } = setup();
    const { playlist } = await resolveAlbum(manager, query);
    manager.withPlayLock = async (_id, task) => {
        manager.queue = { songs: Array(bot.maxQueueSize - 1) };
        return task();
    };
    await assert.rejects(play(manager, { ...opts, albumPlaylist: playlist }), { status: 409, code: 'QUEUE_FULL' });
    assert.equal(calls.some(([name]) => name === 'play'), false);
    assert.equal(playlist.songs.length, 3);
});

test('invalid album sources, incomplete pages and albums without playable tracks do not start playback', async () => {
    const { manager, calls } = setup();
    assert.equal(await resolveAlbum(manager, query.replace('youtube.com', 'example.com')), null);
    assert.equal(await resolveAlbum(manager, 'Luna'), null);
    assert.deepEqual(calls, []);
    manager.apiOps.run = async () => ({ results: [{ song: null }] });
    await assert.rejects(resolveAlbum(manager, query), { code: 'ALBUM_EMPTY' });
    manager.apiOps.run = async () => ({ results: [first], nextCursor: 'same' });
    await assert.rejects(resolveAlbum(manager, query), { code: 'ALBUM_INCOMPLETE' });
});
