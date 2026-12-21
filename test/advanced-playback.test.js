'use strict';

const { ids } = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough, Readable } = require('node:stream');
const { buffer } = require('node:stream/consumers');
const { IntroTrimmer, trimIntro } = require('../src/music/intro-trimmer');
const { installPlaybackLeveling, isLeveled } = require('../src/music/playback-leveling');
const { prefetchNext, cancelPrefetch } = require('../src/music/prefetch');
const { mediaInfo } = require('../src/music/media-cache');
const { TTLCache } = require('../src/core/cache');
const { createAutoplay, score } = require('../src/music/smart-autoplay');
const { YouTubePlugin } = require('../src/music/plugins');
const { startWatch, stopWatch, compatible } = require('../src/music/playback-watch');

const options = { enabled: true, minSeconds: 2, maxSeconds: 10, protect: true };
const pcm = blocks => Buffer.alloc(blocks * 1920);
const tone = Buffer.from([10, 0, 10, 0]);
async function trim(data, changes = {}) {
    let skipped = 0;
    const transform = new IntroTrimmer({ ...options, ...changes }, seconds => { skipped += seconds; });
    const chunks = [data.subarray(0, 7), data.subarray(7, 93543), data.subarray(93543)];
    const output = await buffer(Readable.from(chunks).pipe(transform));
    return { output, skipped };
}

test('intro preserves short pauses and soft audio across odd chunk boundaries', async () => {
    const data = Buffer.concat([pcm(199), tone, pcm(312)]);
    assert.deepEqual(await trim(data), { output: data, skipped: 0 });
    assert.deepEqual(await trim(pcm(99)), { output: pcm(99), skipped: 0 });
    const soft = Buffer.alloc(1920);
    tone.copy(soft);
    assert.equal((await trim(Buffer.concat([soft, pcm(300)]), { protect: false })).skipped, 2.93);
});

test('intro retains 80ms, never cuts internal pauses and caps long silence', async () => {
    const data = Buffer.concat([pcm(250), tone, pcm(400)]);
    assert.deepEqual(await trim(data), { output: data.subarray(242 * 1920), skipped: 2.42 });
    assert.deepEqual(await trim(pcm(1200)), { output: pcm(200), skipped: 10 });
});

test('intro excludes live sources, unknown duration, disabled options and seeks', () => {
    const stream = { stream: Object.assign(new PassThrough(), { vol: 1 }), seekTime: 0 };
    const song = { duration: 20 };
    for (const meta of [{ duration: 0 }, { isLive: true }, { stream: { song: { isLive: true } } }]) {
        assert.equal(trimIntro(stream, { ...song, ...meta }, options), false);
    }
    assert.equal(trimIntro(stream, song, { ...options, maxSeconds: 1 }), false);
    assert.equal(trimIntro(stream, song, { ...options, enabled: false }), false);
    assert.equal(trimIntro({ ...stream, seekTime: 60 }, song, options), false);
});

test('intro works with and without leveling and keeps manual volume and source position', async () => {
    const voice = { play: input => input };
    for (const enabled of [true, false]) {
        installPlaybackLeveling({ voice, songs: [{ duration: 3 }] }, enabled, options);
        const volume = Object.assign(new PassThrough(), { vol: 1 });
        const stream = voice.play({ stream: volume, seekTime: 0 });
        assert.equal(isLeveled(stream), false);
        stream.stream.vol = 0.25;
        assert.equal(volume.vol, 0.25);
        const result = buffer(volume);
        stream.stream.end(pcm(300));
        assert.equal((await result).length, 8 * 1920);
        assert.equal(stream.seekTime, 2.92);
        assert.equal(isLeveled(stream), enabled);
    }
});

test('next track prefetch respects remaining time, reorder, pause, repeat and shutdown', () => {
    const requests = [];
    const next = id => ({ id, stream: { playFromSource: true }, plugin: {
        prefetch: (song, signal) => requests.push({ id: song.id, signal }),
    } });
    const queue = { songs: [{ duration: 180 }, next(2)], currentTime: 130 };
    prefetchNext({}, queue);
    assert.equal(requests.length, 0);
    queue.currentTime = 135;
    prefetchNext({}, queue);
    prefetchNext({}, queue);
    queue.songs[1] = next(3);
    prefetchNext({}, queue);
    assert.deepEqual(requests.map(r => r.id), [2, 3]);
    assert.ok(requests[0].signal.aborted);
    queue.paused = true;
    prefetchNext({}, queue);
    assert.ok(requests[1].signal.aborted);
    queue.paused = false;
    queue.repeatMode = 1;
    prefetchNext({}, queue);
    assert.equal(requests.length, 2);
    queue.repeatMode = 0;
    prefetchNext({}, queue);
    cancelPrefetch(queue);
    assert.ok(requests[2].signal.aborted);
});

test('cancelled speculative request cannot poison a foreground load or reuse expired URLs', async () => {
    const cache = new TTLCache({ ttlMs: 60000 });
    const controller = new AbortController();
    let finish;
    cache.set('x', { url: 'https://media.example/?expire=1' });
    const slow = mediaInfo(cache, 'x', () => new Promise(resolve => { finish = resolve; }), controller.signal);
    const live = await mediaInfo(cache, 'x', () => ({ url: 'active' }));
    controller.abort();
    finish({ url: 'old' });
    await assert.rejects(slow, { name: 'AbortError' });
    assert.equal(cache.get('x'), live);
    assert.equal(live.url, 'active');
});

test('a rejected cached media URL gets one fresh extraction before streaming', async () => {
    let calls = 0;
    const plugin = new YouTubePlugin({
        runner: async () => ({ url: 'https://media.example/' + ++calls }),
        relay: { register: ({ info }) => info.url, warm(url) {
            if (url.endsWith('/1')) throw Error('HTTP 403');
            return url;
        } },
    });
    const song = { url: 'https://www.youtube.com/watch?v=abcdefghijk' };
    await plugin.prefetch(song, new AbortController().signal);
    assert.equal(await plugin.getStreamURL(song), 'https://media.example/2');
    assert.equal(calls, 2);
});

test('autoplay scores completion, repeats, recency, early skips, artist, votes and saves', () => {
    const song = { id: 'x', uploader: { name: 'A' } };
    const row = { song_id: 'x', artist: 'a', end_reason: 'finished' };
    const parts = score(song, song, [row, row, { ...row, emitted_ms: 1000, end_reason: 'skip' }],
        { favorites: 1, votes: 1 });
    assert.deepEqual(parts, { completions: 3, repeated: 2, favorites: 5, artist: 1, early: -4, voted: -6,
        recent: -9, consecutive: -5 });
});

test('autoplay shares the provider call, reranks at finish and isolates server signals', async () => {
    let calls = 0;
    const youtube = { getRelatedSongs: () => { calls++; return ['x', 'y', 'z'].map(id => ({ id })); } };
    const smart = createAutoplay({ youtube });
    const song = { plugin: youtube, id: 'seed' };
    const queue = { id: ids.guild, autoplay: true, songs: [song], previousSongs: [{ id: 'x' }] };
    await smart.prefetch(queue);
    smart.record('other', { id: 'y' }, ids.user, 'favorites', 1);
    smart.record(queue.id, { id: 'z' }, ids.user, 'favorites', 1);
    queue.songs = [];
    assert.equal(smart.fallback(queue, song).id, 'z');
    assert.deepEqual((await youtube.getRelatedSongs(song)).map(s => s.id), ['z', 'y']);
    smart.record(queue.id, { id: 'z' }, ids.user, 'votes', 1);
    assert.equal(smart.fallback(queue, song).id, 'y');
    assert.equal(calls, 1);
    smart.clear(queue);
    assert.equal(smart.fallback(queue, song), undefined);
});

function fixture(t) {
    const calls = [];
    let clock = 0;
    const resource = { playbackDuration: 31000 };
    const voice = { audioPlayer: { state: { resource, status: 'playing' } }, stream: { audioResource: resource },
        connection: { state: { status: 'ready' } } };
    const youtube = { getStreamURL: async item => { calls.push(item.id); return 'new'; }, search: async () => [] };
    const song = { duration: 180, id: 'initial', plugin: youtube, name: 'Track', uploader: { name: 'Artist' },
        stream: { playFromSource: true, url: 'old' } };
    const queue = { id: ids.guild, voice, songs: [song, {}], currentTime: 31, seek: async pos => calls.push(pos),
        skip: async () => { calls.push('skip'); queue.songs.shift(); }, stop: async () => { queue.stopped = true; },
        textChannel: { send: async () => calls.push('notice') } };
    const manager = { youtube, getQueue: () => queue, prefetchNext() {}, publishSync() {}, translator: () => () => 'error',
        withPlayLock: async (id, task) => { assert.equal(id, ids.guild); calls.push('lock'); return task(); } };
    const tick = startWatch(manager, queue, song, () => clock);
    t.after(() => stopWatch(queue));
    return { calls, voice, song, queue, resource, youtube, manager, tick: ms => { clock += ms; return tick(); } };
}

test('watch ignores pause, native voice reconnect, progressing silent audio and resource swaps', async t => {
    const { tick, queue, voice, calls, resource } = fixture(t);
    await tick(0);
    queue.paused = true;
    await tick(60000);
    queue.paused = false;
    voice.connection.state.status = 'disconnected';
    await tick(60000);
    voice.connection.state.status = 'ready';
    resource.playbackDuration += 20000;
    await tick(20000);
    voice.audioPlayer.state.resource = voice.stream.audioResource = { playbackDuration: 0 };
    await tick(25000);
    await tick(19999);
    assert.deepEqual(calls, []);
    await tick(1);
    assert.deepEqual(calls, ['initial', 'lock', 29]);
});

test('failed fresh resolution and alternative advance the queue within one guild lock', async t => {
    const { tick, calls, youtube } = fixture(t);
    youtube.getStreamURL = async () => { throw Error('timeout'); };
    youtube.search = async () => [];
    await tick(0);
    await tick(20000);
    await tick(20000);
    assert.deepEqual(calls, ['lock', 'notice', 'skip']);
});

test('watch checks again inside the guild lock when a queued operation overtakes recovery', async t => {
    const { tick, calls, manager, song, queue } = fixture(t);
    manager.withPlayLock = (_id, task) => { queue.songs.shift(); return task(); };
    await tick(0);
    await tick(20000);
    assert.deepEqual(calls, ['initial']);
    assert.equal(song.stream.url, 'old');
});

test('watch retries once per source then notifies and advances without looping', async t => {
    const { tick, calls, song, youtube } = fixture(t);
    const match = { ...song, name: 'Track (Official Audio)', id: 'alternate01', duration: 181 };
    assert.ok(compatible(song, match));
    for (const change of [{ id: 'bad-id' }, { isLive: true }, { ageRestricted: true }, { duration: 193 }, { name: 'Remix' },
        { uploader: { name: 'Other' } }]) assert.ok(!compatible(song, { ...match, ...change }));
    youtube.search = async () => [match];
    await tick(0);
    for (let i = 0; i < 4; i++) await tick(21000);
    assert.deepEqual(calls, ['initial', 'lock', 29, 'alternate01', 'lock', 29, 'lock', 'notice', 'skip']);
});

test('watch abandons pending recovery after user skip, progress, pause, seek or shutdown', async t => {
    for (const scenario of ['skip', 'progress', 'pause', 'seek', 'shutdown']) {
        const { tick, queue, song, voice, resource, calls, youtube, manager } = fixture(t);
        let finish;
        youtube.getStreamURL = () => new Promise(resolve => { finish = resolve; });
        await tick(0);
        const pending = tick(21000);
        if (scenario === 'skip') queue.songs.shift();
        if (scenario === 'progress') resource.playbackDuration += 20;
        if (scenario === 'pause') queue.paused = true;
        if (scenario === 'seek') voice.stream.audioResource = {};
        if (scenario === 'shutdown') manager.shuttingDown = true;
        finish('recovered');
        await pending;
        assert.deepEqual(calls, []);
        assert.equal(song.stream.url, 'old');
    }
});

test('failed live source stops without seeking, searching or retrying forever', async t => {
    const { tick, calls, queue, youtube, song } = fixture(t);
    queue.songs = [song];
    song.isLive = true;
    youtube.getStreamURL = async () => { throw Error('timeout'); };
    youtube.search = async () => assert.fail('live search');
    await tick(0);
    await tick(21000);
    assert.equal(queue.stopped, true);
    assert.deepEqual(calls, ['lock', 'notice']);
});
