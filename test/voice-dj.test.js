'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Song, Playlist } = require('distube');
const { matchVoiceCommand } = require('../src/voice/matcher');
const { dispatchVoiceCommand } = require('../src/voice/dispatcher');
const { songAnswer } = require('../src/voice/song-info');
const { createRecognition } = require('../src/voice/recognition');
const { parsePlan, library, ranker } = require('../src/voice/session-plan');
const { enqueueSession, resolvePlan, candidates } = require('../src/voice/session');
const { play } = require('../src/music/playback');
const { watchUrl } = require('../src/music/plugins-base');

const request = 'Ignite, quiero una hora de bachata, comienza con Aventura, evita repetir canciones de ayer y termina con algo más tranquilo.';
const plan = { source: 'dj', name: 'bachata', seconds: 3600, start: 'aventura', yesterday: true, calm: true };
function track(n, changes = {}) {
    const id = String(n).padStart(11, '0');
    return { id, name: 'Tema ' + n, source: 'youtube', playFromSource: true, uploader: { name: 'Aventura' },
        url: watchUrl(id), duration: 240, ...changes };
}

function setup() {
    const guild = { id: 'g', members: { me: { voice: { channelId: 'c' } }, cache: new Map() } };
    const voiceChannel = { guild, id: 'c', permissionsFor: () => ({ has: () => true }) };
    const member = { id: 'speaker', user: { id: 'speaker' }, voice: { channel: voiceChannel } };
    guild.members.cache.set(member.id, member);
    const queue = { songs: [track(0)], voiceChannel };
    const tracks = Array.from({ length: 20 }, (_, index) => track(index + 1));
    const manager = {
        getQueue: () => queue, state: () => ({}), translator: () => key => key,
        client: { guilds: { cache: new Map([['g', guild]]) } },
        youtube: {
            search: async query => query.includes('suave') ? [track(23)] : tracks,
            getRelatedSongs: async () => tracks,
            resolve: async url => new Song(track(Number(new URL(url).searchParams.get('v')))),
        },
        distube: { voices: { get: () => null }, play: async (_channel, list) => {
            assert.ok(list instanceof Playlist);
            assert.ok(manager.locked);
            queue.songs.push(...list.songs);
        } },
        async withPlayLock(_id, task) {
            manager.locked = true;
            try { return await task(); } finally { manager.locked = false; }
        },
        play: options => play(manager, options),
    };
    const payload = { guildId: guild.id, channelId: 'c', member, commandId: 'radio', query: 'aventura' };
    return { manager, payload, queue };
}

test('voice examples honor wake word, configured bindings and phrase precedence', () => {
    for (const [phrase, id] of [
        ['¿qué canción está sonando?', 'track'], ['¿quién canta esto?', 'artist'],
        ['¿quién pidió esta canción?', 'requester'], ['¿cuánto falta para que termine?', 'remaining'],
        ['inicia una radio de Aventura', 'radio'], ['pon música parecida a esta canción', 'similar'],
        ['crea una radio de mis favoritos', 'radio'], ['inicia una radio de mi playlist de fiesta', 'radio'],
        ['pon Aventura', 'play'],
    ]) {
        assert.equal(matchVoiceCommand('Ignite, ' + phrase).commandId, id);
        assert.equal(matchVoiceCommand(phrase).matched, false);
    }
    assert.equal(matchVoiceCommand('ignite quiero salir').matched, false);
    assert.equal(matchVoiceCommand('ignite dime el tema', { customBindings: [
        { phrase: 'dime el tema', command_id: 'track' },
    ] }).commandId, 'track');
});

test('song metadata and remaining time are spoken without guessing unknown values', () => {
    const queue = { songs: [track(0)], currentTime: 150 };
    assert.equal(songAnswer('track', queue), 'Está sonando Tema 0.');
    assert.equal(songAnswer('artist', queue), 'El artista es Aventura.');
    assert.equal(songAnswer('remaining', queue), 'Quedan 1 minuto 30 segundos.');
    assert.equal(songAnswer('artist', null), 'No hay ninguna canción sonando.');
    queue.songs[0].isLive = true;
    assert.equal(songAnswer('remaining', queue), 'No tengo ese dato de esta canción.');
});

test('recognition respects parallel utterances, expiry and detachment', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const states = [];
    const rec = createRecognition('g', s => states.push(s));
    const one = rec.begin();
    one.stage('processing');
    const two = rec.begin();
    one.stage('executing');
    one.finish(false);
    two.finish(true);
    t.mock.timers.tick(3001);
    const late = rec.begin();
    rec.close();
    late.stage('executing');
    late.finish(true);
    assert.deepEqual(states, ['waiting', 'listening', 'processing', 'executing', 'listening', 'error', 'waiting', 'listening', 'offline']);
});

test('the DJ parses duration and constraints and rejects unsupported limits', () => {
    const match = matchVoiceCommand(request);
    assert.equal(match.commandId, 'dj');
    assert.deepEqual(parsePlan('dj', match.query), plan);
    assert.equal(parsePlan('dj', 'media hora de salsa').seconds, 1800);
    assert.equal(parsePlan('dj', '200 minutos de salsa'), null);
    assert.equal(parsePlan('dj', 'una hora de salsa evita todo'), null);
});

test('favorite and playlist radios read only the speaker library and use related songs', async () => {
    const db = {
        from(table) { this.table = table; return this; }, select() { return this; }, order() { return this; },
        eq(key, value) { assert.deepEqual([key, value], ['user_id', 'speaker']); return this; },
        limit() { return { data: this.table === 'user_playlists'
            ? [{ name: 'Fiésta', tracks: [track(2), track(3, { source: 'spotify' })] }]
            : [{ song_id: track(1).id }, { song_id: 'https://invalid' }] }; },
    };
    for (const [name, n] of [['mis favoritos', 1], ['mi playlist de fiesta', 2]]) {
        const source = parsePlan('radio', name);
        const ids = await library(source, 'speaker', db);
        assert.deepEqual(ids, [track(n).id]);
        const result = await candidates({ getRelatedSongs: async seed => {
            assert.equal(seed.id, ids[0]);
            return [track(7)];
        } }, 'g', source, null, ids, items => items);
        assert.deepEqual(result.pool, [track(7)]);
    }
    assert.deepEqual(await library(parsePlan('radio', 'mi playlist de otra'), 'speaker', db), []);
});

test('ranking excludes yesterday UTC, current queue, invalid songs and prefers favorites', () => {
    const rank = ranker(plan, { songs: [track(1)] }, [{ played_at: '2026-01-01', song_id: track(2).id }],
        [track(5).id], Date.parse('2026-01-02T23:00Z'));
    assert.deepEqual(rank([track(1), track(2), track(3, { isLive: true }), track(4), track(5), track(6, { ageRestricted: true })]),
        [track(5), track(4)]);
});

test('resolved DJ sessions preserve the requested edges and duration, deduplicate, and skip unavailable audio', async () => {
    const { manager } = setup();
    const choices = await candidates(manager.youtube, 'g', plan, null, [], list => list);
    const resolve = manager.youtube.resolve;
    manager.youtube.resolve = async url => url === track(2).url ? Promise.reject(Error('gone')) : resolve(url);
    const songs = await resolvePlan(manager.youtube, {}, plan, choices, 50, Date.now() + 1000);
    assert.equal(songs[0].id, track(1).id);
    assert.equal(songs.at(-1).id, track(23).id);
    assert.ok(!songs.some(song => song.id === track(2).id));
    assert.equal(new Set(songs.map(song => song.id)).size, 15);
    assert.equal(songs.reduce((sum, song) => sum + song.duration, 0), 3600);
    assert.deepEqual(await resolvePlan(manager.youtube, {}, plan, choices, 3, Date.now() + 1000), []);
});

test('radio goes through the dispatcher and the real play lock, never skips the current song', async () => {
    const { manager, payload, queue } = setup();
    const result = await dispatchVoiceCommand(manager, { ...payload, text: 'ignite inicia una radio de aventura',
        userId: 'speaker' }, { settings: { tts_feedback_enabled: false } });
    assert.equal(result.executed, true, result.error);
    assert.equal(queue.songs.length, 9);
    assert.equal(queue.songs[0].id, track(0).id);
    assert.equal(queue.songs[1].metadata.requesterId, 'speaker');
    assert.match(result.ttsMessage, /8 temas/);
});

test('radio fails closed on permission denial, repeat or queue changes inside the lock', async () => {
    const { manager, payload, queue } = setup();
    await assert.rejects(enqueueSession(manager, { ...payload, channelId: 'elsewhere' }), /VOICE_PERMISSION/);
    await assert.rejects(enqueueSession(manager, { ...payload, isActive: () => false }), /VOICE_INACTIVE/);
    queue.repeatMode = 1;
    await assert.rejects(enqueueSession(manager, payload), /VOICE_QUEUE_CHANGED/);
    queue.repeatMode = 0;
    manager.withPlayLock = async (_, run) => { queue.songs.push(track(9)); return run(); };
    await assert.rejects(enqueueSession(manager, payload), /VOICE_QUEUE_CHANGED/);
    assert.equal(queue.songs.length, 2);
});

test('personal radio verifies the Discord identity before fetching editor tracks', async () => {
    const speaker = '111111111111111111';
    const list = { name: 'Fiésta', url: 'ignite:id', tracks: [track(1), track(1), track(2, { source: 'spotify' })] };
    const source = parsePlan('radio', 'mi lista fiesta');
    const refs = ['foreign', 'mine'].map(owner_id => ({ owner_id, item_key: 'playlist:ignite:id', name: list.name }));
    let payloads = 0;
    const external = [];
    const db = {
        auth: { admin: { getUserById: async id => ({ data: { user: {
            id, identities: [{ provider: id === 'mine' ? 'discord' : 'other', id: speaker }],
        } } }) } },
        from(table) { this.table = table; this.filters = {}; return this; },
        select(fields) { this.fields = fields; return this; },
        eq(key, value) { this.filters[key] = value; return this; },
        order() { return this; }, like() { return this; }, ilike() { return this; },
        limit() {
            if (this.table === 'user_playlists') {
                assert.equal(this.filters.user_id, speaker);
                return { data: external };
            }
            assert.equal(this.table, 'favorite_playlists');
            assert.doesNotMatch(this.fields, /(^|,)payload(,|$)/);
            return { data: refs };
        },
        maybeSingle() {
            assert.equal(this.fields, 'payload');
            assert.deepEqual(this.filters, { owner_id: 'mine', item_key: 'playlist:ignite:id' });
            payloads++;
            return { data: { payload: { kind: 'playlist', value: list } } };
        },
    };
    assert.deepEqual(await library(source, speaker, db), [track(1).id]);
    assert.equal(payloads, 1);
    external.push({ name: 'fiesta', tracks: [track(8)] });
    assert.deepEqual(await library(source, speaker, db), []);
    list.url = 'ignite:changed';
    await assert.rejects(library(source, speaker, db), /VOICE_LIBRARY_CHANGED/);
    refs.push({ ...refs[1], item_key: 'playlist:ignite:other' });
    await assert.rejects(library(source, speaker, db), /VOICE_AMBIGUOUS_PLAYLIST/);
    db.auth.admin.getUserById = async () => ({ error: true });
    await assert.rejects(library(source, speaker, db), /VOICE_LIBRARY_UNAVAILABLE/);
    assert.equal(payloads, 3);
});

test('DJ stops resolving further batches once the queue changes', async () => {
    const { manager } = setup();
    let calls = 0;
    const resolve = manager.youtube.resolve;
    manager.youtube.resolve = url => { calls++; return resolve(url); };
    const choices = { pool: [track(1), track(2), track(3), track(4)] };
    await assert.rejects(resolvePlan(manager.youtube, {}, {}, choices, 8, Date.now() + 5000, () => {
        if (calls) throw Error('VOICE_QUEUE_CHANGED');
    }), /VOICE_QUEUE_CHANGED/);
    assert.equal(calls, 2);
});
