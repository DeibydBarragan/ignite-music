'use strict';

// Offline integration check through FFmpeg, DisTube, the PCM pipeline and Opus.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { DisTubeStream } = require('distube');
const { createAudioPlayer, NoSubscriberBehavior } = require('@discordjs/voice');
const { createProbe } = require('../src/music/desktop-diagnostics');
const { installPlaybackLeveling } = require('../src/music/playback-leveling');

const ffmpeg = process.env.FFMPEG_PATH || require('ffmpeg-static') || 'ffmpeg';

async function run(url, enabled) {
    const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
    const queue = {
        songs: [{ source: 'file', duration: 4, timing: { requestedAt: Date.now(), resolvedAt: Date.now() } }],
        voice: { audioPlayer: player, play(input) { player.play(input.audioResource); input.spawn(); } },
    };
    const events = [];
    createProbe(event => events.push(event)).attach(queue);
    installPlaybackLeveling(queue, true, { enabled, minSeconds: 2, maxSeconds: 10, protect: true });
    const stream = new DisTubeStream(url, { ffmpeg: { path: ffmpeg, args: { global: {}, input: {}, output: {} } } });
    try {
        const finished = once(player, 'idle', { signal: AbortSignal.timeout(12000) });
        stream.once('error', err => player.emit('error', err));
        queue.voice.play(stream);
        await finished;
        assert.equal(events.length, 1);
        assert.equal(events[0].leveling, true);
        assert.equal(stream.seekTime, enabled ? 2.92 : 0);
        const emitted = stream.audioResource.playbackDuration;
        assert.equal(emitted + 1000 * stream.seekTime, 4000);
        process.stdout.write(JSON.stringify({ enabled, removedSeconds: stream.seekTime, emittedMs: emitted, ...events[0] }) + '\n');
    } finally {
        player.stop(true);
        stream.kill();
    }
}

async function main() {
    const pcm = execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=1',
        '-af', 'adelay=3000:all=1', '-ac', '2', '-ar', '48000', '-f', 'wav', 'pipe:1'], { windowsHide: true });
    const server = createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': pcm.length });
        res.end(pcm);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const url = 'http://127.0.0.1:' + server.address().port + '/tone.wav';
        await run(url, false);
        await run(url, true);
    } finally { server.close(); }
}

void main();
