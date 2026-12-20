'use strict';

const { PcmLeveler } = require('./pcm-leveler');

function provider(source) {
    const text = String(source || '').toLowerCase();
    if (text.includes('spotify')) return 'spotify';
    if (text.includes('youtube') || text.includes('youtu.be')) return 'youtube';
    if (text.includes('soundcloud')) return 'soundcloud';
    return 'other';
}

// Only anonymous measurements cross the existing shard IPC channel.
function publish(client, event) {
    if (process.env.IGNITE_DIAGNOSTICS !== '1' || !client?.shard) return;
    try {
        void client.shard.send({ igniteMonitor: event }).catch(() => {});
    } catch { /* The parent may have closed IPC during shutdown. */ }
}

function forward(message, shard, parent = process) {
    if (!parent.connected || !message?.igniteMonitor || process.env.IGNITE_DIAGNOSTICS !== '1') return;
    try {
        parent.send({ igniteMonitor: message.igniteMonitor, shard }, () => {});
    } catch { /* Never block playback on diagnostics. */ }
}

// Snapshot the first FFmpeg PCM block, before the leveler and manual volume.
// No retained buffers, extra pipe or change to the stream's backpressure.
function pcmSnapshot(chunk) {
    if (!Buffer.isBuffer(chunk) || chunk.length < 2) return {};
    const n = Math.min(2048, Math.floor(chunk.length / 2));
    let peak = 0, power = 0;
    for (let i = 0; i < n; i++) {
        const value = chunk.readInt16LE(i * 2);
        peak = Math.max(peak, Math.abs(value));
        power += value * value;
    }
    const db = value => value ? Math.round(200 * Math.log10(value / 32768)) / 10 : null;
    return { peak: db(peak), rms: db(Math.sqrt(power / n)), silent: !peak };
}

function createProbe(send, now = Date.now) {
    const contexts = new WeakMap();
    const ends = new WeakMap();
    const retry = new WeakSet();
    function finish(queue, song, premature, attempting) {
        if (premature) send({ type: 'cut', attempting });
        if (attempting) retry.add(song);
        else ends.set(queue, now());
    }

    function observe(voice, stream, queue) {
        const song = queue?.songs?.[0];
        const player = voice.audioPlayer;
        if (!song || !player?.on || !stream?.audioResource || typeof stream.spawn !== 'function') return;
        const timing = song.timing;
        const ended = ends.get(queue);
        ends.delete(queue);
        const recovered = retry.delete(song);
        const measurements = {
            type: 'playing', source: provider(song.source), recovered,
            resolveMs: timing ? timing.resolvedAt - timing.requestedAt : null,
        };
        const spawn = stream.spawn;
        stream.spawn = function (...args) {
            const began = now();
            const result = spawn.apply(this, args);
            const stdout = this.process?.stdout;
            if (stdout?.readableFlowing) stdout.once('data', chunk => {
                measurements.ffmpegMs = now() - began;
                Object.assign(measurements, pcmSnapshot(chunk));
            });
            return result;
        };
        const done = () => {
            player.off('stateChange', change);
            stream.stream?.off?.('close', done);
        };
        const change = (previous, next) => {
            if (next.resource !== stream.audioResource) {
                if (previous.resource === stream.audioResource) done();
                return;
            }
            if (next.status !== 'playing') return;
            done();
            const started = now();
            send({
                ...measurements, leveling: stream.stream instanceof PcmLeveler,
                firstMs: timing && !timing.queued ? started - timing.requestedAt : null,
                gapMs: ended == null ? null : started - ended,
            });
        };
        player.on('stateChange', change);
        stream.stream?.once?.('close', done);
    }

    function attach(queue) {
        const voice = queue.voice;
        if (!voice || typeof voice.play !== 'function') return;
        if (!contexts.has(voice)) {
            const play = voice.play;
            voice.play = function (stream) {
                observe(this, stream, contexts.get(this));
                return play.call(this, stream);
            };
        }
        contexts.set(voice, queue);
    }
    return { attach, finish };
}

function bind(manager, Events) {
    if (process.env.IGNITE_DIAGNOSTICS !== '1') return;
    const { client, distube } = manager;
    const send = event => publish(client, event);
    const probe = createProbe(send);
    manager.diagnostics = probe;
    distube.on(Events.INIT_QUEUE, probe.attach);
    distube.on(Events.ERROR, (_error, _queue, song) => send({ type: 'failure', source: provider(song?.source) }));
    const heartbeat = () => send({ type: 'gateway', ping: client.ws?.ping, connected: client.isReady() });
    const timer = setInterval(heartbeat, 5000);
    timer.unref();
    client.once('clientReady', heartbeat);
}

module.exports = { bind, forward, publish, provider, createProbe, pcmSnapshot };
