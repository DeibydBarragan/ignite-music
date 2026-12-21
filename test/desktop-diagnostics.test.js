'use strict';

require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createProbe, pcmSnapshot, forward, provider } = require('../src/music/desktop-diagnostics');
const { installPlaybackLeveling } = require('../src/music/playback-leveling');

test('desktop observes PCM and first player state without consuming audio, including a recovery', () => {
    const sent = [];
    let time = 1200;
    const probe = createProbe(event => sent.push(event), () => time);
    const player = new EventEmitter();
    const song = { source: 'YouTube', name: 'private', timing: { requestedAt: 1000, resolvedAt: 1080 } };
    const queue = { songs: [song], voice: { audioPlayer: player, play(stream) { stream.spawn(); return stream; } } };
    probe.attach(queue);
    installPlaybackLeveling(queue);
    function play() {
        const stream = queue.voice.play({
            stream: Object.assign(new PassThrough(), { vol: 1 }), audioResource: {},
            spawn() {
                this.process = { stdout: new PassThrough() };
                this.process.stdout.pipe(this.stream);
            },
        });
        time += 22;
        stream.process.stdout.write(Buffer.from([0,64,0,64]));
        time += 12;
        player.emit('stateChange', {}, { resource: stream.audioResource, status: 'playing' });
        assert.equal(player.listenerCount('stateChange'), 0);
        stream.stream.destroy();
    }
    play();
    assert.deepEqual(sent[0], { type: 'playing', source: 'youtube', leveling: false, recovered: false,
        resolveMs: 80, firstMs: 234, gapMs: null, ffmpegMs: 22, peak: -6, rms: -6, silent: false });
    delete song.timing;
    probe.finish(queue, song, true, true);
    play();
    assert.deepEqual(sent[1], { type: 'cut', attempting: true });
    assert.equal(sent[2].recovered, true);
    probe.finish(queue, song, false, false);
    queue.songs[0] = { source: 'spotify', timing: { queued: true, requestedAt: 1, resolvedAt: 2 } };
    play();
    assert.equal(sent[3].gapMs, 34);
    assert.equal(sent[3].firstMs, null);
    assert.ok(!JSON.stringify(sent).includes('private'));
});

test('silent PCM is distinct from missing data and IPC remains optional', () => {
    assert.deepEqual(pcmSnapshot(Buffer.alloc(17)), { silent: true, peak: null, rms: null });
    assert.deepEqual(pcmSnapshot(null), {});
    assert.equal(provider('https://private.invalid/title'), 'other');
    const original = process.env.IGNITE_DIAGNOSTICS;
    try {
        process.env.IGNITE_DIAGNOSTICS = '1';
        const sent = [];
        const parent = { connected: true, send: data => sent.push(data) };
        forward({ _ready: true }, 1, parent);
        forward({ igniteMonitor: {type:'gateway'}, extra:'private' }, 1, parent);
        assert.deepEqual(sent, [{ igniteMonitor: {type:'gateway'}, shard:1 }]);
        parent.connected = false;
        forward({ igniteMonitor: {} }, 1, parent);
        assert.equal(sent.length, 1);
    } finally {
        if (original === undefined) delete process.env.IGNITE_DIAGNOSTICS;
        else process.env.IGNITE_DIAGNOSTICS = original;
    }
});

test('Desktop reports failures without registering extra DisTube listeners', (t) => {
    const old = process.env.IGNITE_DIAGNOSTICS;
    process.env.IGNITE_DIAGNOSTICS = '1';
    t.after(() => {
        if (old === undefined) delete process.env.IGNITE_DIAGNOSTICS;
        else process.env.IGNITE_DIAGNOSTICS = old;
    });
    const sent = [];
    const distube = new EventEmitter().setMaxListeners(1);
    const client = Object.assign(new EventEmitter(), {
        shard: { send: async message => sent.push(message.igniteMonitor) }, isReady: () => true,
    });
    const manager = { client, distube, relay: { errorFor: () => null } };
    const { bindDisTubeEvents } = require('../src/music/events');
    const { voiceReceiver } = require('../src/voice/receiver');
    bindDisTubeEvents(manager);
    bindDisTubeEvents({ client, distube: new EventEmitter() });
    assert.equal(voiceReceiver.listenerCount('error'), 1);
    assert.equal(distube.listenerCount('initQueue'), 1);
    assert.equal(distube.listenerCount('error'), 1);
    assert.equal(distube.getMaxListeners(), 1);
    distube.emit('error', Error('test'), null, { source: 'youtube', name: 'test' });
    assert.deepEqual(sent, [{ type: 'failure', source: 'youtube' }]);
});
