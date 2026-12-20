'use strict';

const { ids } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JsonStore } = require('../src/core/store');
const { Listening } = require('../src/music/listening');
const { summarize } = require('../src/music/statistics');
const { createTracker } = require('../src/music/play-history');
const { load } = require('../src/music/statistics-source');
const { statistics } = require('../src/api/v1/stats.routes');

const opts = { scope: 'requests', period: '2026-01', tz: 'America/Bogota', userId: ids.user };
const row = { song_id: 'abc', title: 'Reggaetón', artist: 'A', user_id: ids.user, username: 'Ana',
    duration: 300, played_at: '2026-01-01T05:10Z' };

test('calendar uses local month, previous year boundary, requester isolation and measured time only', () => {
    const data = [row, { ...row, played_at: '2026-01-01T04:59Z' },
        { ...row, play_kind: 'request', emitted_ms: 2000, played_at: '2026-01-02T05:00Z' },
        { ...row, user_id: 'other', username: 'Bob' }, { ...row, play_kind: 'autoplay' }];
    const result = summarize(data, opts);
    assert.deepEqual(result.totals, { plays: 2, measured: 1, ms: 2000, legacy: 1, tracks: 1, artists: 1 });
    assert.equal(result.previous.period, '2025-12');
    assert.equal(result.previous.plays, 1);
    assert.equal(result.heat[3][0], 1);
    assert.equal(result.peak, 0);
    assert.equal(result.records.streak, 2);
    assert.equal(result.classified, 2);
    assert.deepEqual(result.users, []);
    const guild = summarize(data, { ...opts, scope: 'guild', period: 'all' });
    assert.equal(guild.totals.plays, 5);
    assert.equal(guild.users[0].plays, 3);
    assert.equal(guild.timeline.length, 2);
    assert.equal(guild.records.busiest.plays, 3);
    assert.equal(guild.previous, null);
    assert.ok(!JSON.stringify(guild).includes(ids.user));
});

test('guild history paginates, merges local measurements by id and discloses offline fallback', async () => {
    const store = { initialize() {}, get: () => [{ id: '0', emitted_ms: 4000 }] };
    const db = { from: () => ({
        select() { return this; }, eq() { return this; }, order() { return this; },
        range(offset) { this.offset = offset; return this; },
        abortSignal() {
            return { data: Array.from({ length: this.offset ? 1 : 500 }, (_, i) => ({ id: String(i + this.offset) })) };
        },
    }) };
    const { rows } = await load(ids.guild, db, store);
    assert.equal(rows.length, 501);
    assert.equal(rows[0].emitted_ms, 4000);
    assert.equal((await load(ids.guild, null, store)).truncated, true);
});

test('presence is opt-in, excludes deaf time, clears on revoke and never enters public history', async () => {
    const store = new JsonStore(require('node:path').join(process.env.DATA_DIR, 'listening'));
    await store.initialize();
    const listening = new Listening(store);
    const resource = { playbackDuration: 0 };
    const state = { id: ids.user, channelId: 'a', member: { user: { bot: false } } };
    const queue = { id: ids.guild, voice: { audioPlayer: { state: { resource } } },
        voiceChannel: { id: 'a', guild: { voiceStates: { cache: new Map([[ids.user, state]]) } } } };
    const tracker = createTracker((_g, _s, data) => { assert.ok(!JSON.stringify(data).includes(ids.user)); }, listening);
    const configure = enabled => listening.configure(ids.guild, ids.user, enabled, () => tracker.presence(queue));
    const read = () => listening.read(ids.guild, ids.user);
    tracker.start(queue, { name: 'Test' });
    resource.playbackDuration = 2000;
    await configure(true);
    resource.playbackDuration = 3100;
    state.selfDeaf = true;
    tracker.presence(queue);
    resource.playbackDuration = 5000;
    tracker.end(queue, 'finished');
    await tracker.drain();
    assert.equal(read().rows[0].emitted_ms, 1100);
    state.selfDeaf = false;
    tracker.start(queue, { name: 'Erase' });
    await configure(false);
    assert.equal(read(), null);
    await configure(true);
    tracker.end(queue, 'stop');
    await tracker.drain();
    assert.deepEqual(read().rows, []);
    await configure(false);
});

test('nonmembers cannot read or change stats', async () => {
    const music = { client: { guilds: { cache: new Map() } } };
    await assert.rejects(statistics(music, opts), /Forbidden/);
});
