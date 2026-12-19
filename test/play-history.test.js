'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createTracker, restore } = require('../src/music/play-history');
const { playRow } = require('../src/music/history');

test('autoplay cannot inherit a human request from the previous track metadata', () => {
    const song = {
        metadata: { requesterUser: { id: '123', username: 'user' } },
        uploader: { url: 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv' },
        duration: 123.4,
    };
    const requested = playRow('guild', song, {});
    assert.equal(requested.user_id, '123');
    assert.equal(requested.play_kind, 'request');
    assert.equal(requested.artist_key, 'youtube:UCabcdefghijklmnopqrstuv');
    for (const origin of [{ autoplay: true }, { member: { user: { bot: true } } }]) {
        const auto = playRow('guild', { ...song, ...origin }, {});
        assert.equal(auto.user_id, null);
        assert.equal(auto.username, null);
        assert.equal(auto.play_kind, 'autoplay');
    }
    assert.equal(playRow('guild', { metadata: { devMode: true } }, {}), null);
});

function fixture() {
    const audioPlayer = new EventEmitter();
    const resource = { playbackDuration: 0 };
    audioPlayer.state = { resource };
    const human = { channelId: 'voice', member: { user: { bot: false } } };
    const cache = new Map([['member', human]]);
    const song = { id: 'one' };
    const queue = {
        id: 'guild', voice: { audioPlayer }, songs: [song],
        voiceChannel: { id: 'voice', guild: { voiceStates: { cache } } },
    };
    const records = [];
    const tracker = createTracker(async (_guild, _song, data) => { records.push(data); });
    return { audioPlayer, resource, song, human, queue, records, tracker };
}

test('emitted time uses audio resource deltas, not seek position or time paused', async () => {
    const { tracker, resource, queue, human, audioPlayer, records, song } = fixture();
    tracker.start(queue, song);
    resource.playbackDuration = 2400;
    human.selfDeaf = true;
    tracker.presence(queue);
    resource.playbackDuration = 3700;
    const next = { resource: { playbackDuration: 0 }, seekTime: 180 };
    audioPlayer.emit('stateChange', audioPlayer.state, next);
    audioPlayer.emit('stateChange', next, { ...next, status: 'paused' });
    next.resource.playbackDuration = 800;
    tracker.end(queue, 'skip');
    tracker.end(queue, 'stop');
    await tracker.drain();
    assert.equal(records.length, 2);
    assert.equal(records[0].id, records[1].id);
    assert.equal(records[0].ended_at, null);
    assert.equal(records[1].end_reason, 'skip');
    assert.equal(records[1].emitted_ms, 4500);
    assert.equal(records[1].audience_ms, 2400);
    assert.equal(audioPlayer.listenerCount('stateChange'), 0);
});

test('recovery and session restore reuse one event, actual repeats get a new id', async () => {
    const { tracker, resource, queue, song, records } = fixture();
    tracker.start(queue, song);
    resource.playbackDuration = 2000;
    tracker.start(queue, song);
    const checkpoint = tracker.checkpoint(queue);
    tracker.end(queue, 'shutdown');
    await tracker.drain();
    assert.equal(records.length, 2);
    const restored = { id: song.id };
    restore(restored, checkpoint);
    queue.songs = [restored];
    resource.playbackDuration = 0;
    tracker.start(queue, restored);
    resource.playbackDuration = 500;
    tracker.end(queue, 'finished');
    tracker.start(queue, restored);
    tracker.end(queue, 'error');
    await tracker.drain();
    const finished = records.find(row => row.end_reason === 'finished');
    const failed = records.find(row => row.end_reason === 'error');
    assert.equal(finished.id, checkpoint.id);
    assert.equal(finished.played_at, checkpoint.played_at);
    assert.equal(finished.emitted_ms, 2500);
    assert.notEqual(finished.id, failed.id);
});

test('dev mode, missing audience, bot listeners and late errors are handled separately', async () => {
    const { tracker, queue, song, records, human, resource } = fixture();
    tracker.start(queue, { metadata: { devMode: true } });
    assert.equal(tracker.checkpoint(queue), undefined);
    human.member.user.bot = true;
    tracker.start(queue, song);
    resource.playbackDuration = 500;
    assert.equal(tracker.checkpoint(queue).audience_ms, 0);
    tracker.end(queue, 'error', { id: song.id });
    delete queue.voiceChannel;
    tracker.presence(queue);
    resource.playbackDuration += 500;
    tracker.end(queue, 'disconnect');
    await tracker.drain();
    assert.equal(records.length, 2);
    assert.equal(records[1].end_reason, 'disconnect');
    assert.equal(records[1].audience_ms, null);
    assert.equal(records[1].emitted_ms, 1000);
});
