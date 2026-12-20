'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
require('./helpers');
const { renderWaveform, waveform } = require('../src/music/soundboard-clips');
const config = require('../src/config');
const { clipFilter } = require('../src/music/clip-effects');

test('only named clip effects can be supplied, including for offline preview', async () => {
    const { preview } = require('../src/music/soundboard-clips');
    assert.equal(clipFilter(), 'loudnorm=I=-16:TP=-1.5:LRA=11');
    for (const effect of ['constructor', 'volume=42', ['echo'], {}, null]) {
        await assert.rejects(preview({ effect }), /Efecto/);
    }
});

test('each FFmpeg preset renders audio from the same synthetic clip', t => {
    const ffmpeg = config.ffmpegPath || require('ffmpeg-static') || 'ffmpeg';
    if (spawnSync(ffmpeg, ['-version'], { windowsHide: true }).error?.code === 'ENOENT') return t.skip('FFmpeg unavailable');
    const sizes = {};
    for (const name of ['original', 'echo', 'reverb', 'distortion', 'slow', 'fast', 'low', 'high', 'bass', 'phone', 'robot']) {
        const result = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
            '-af', clipFilter(name), '-ar', '48000', '-f', 's16le', 'pipe:1'], { windowsHide: true });
        assert.equal(result.status, 0, name + ': ' + result.stderr);
        assert.ok(result.stdout.some(byte => byte !== 0));
        sizes[name] = result.stdout.length;
    }
    assert.ok(sizes.slow > sizes.original && sizes.fast < sizes.original);
});

test('invalid or ambiguous waveform ranges fail before fetching audio', async () => {
    for (const [startSeconds, endSeconds] of [['', 5], [['0'], 10], [0, 61], [2, 2], [-1, 5], [1, Infinity]]) {
        await assert.rejects(waveform({ videoId: 'abcdefghijk', startSeconds, endSeconds }), /rango/);
    }
});

test('the waveform follows both boundaries of the selected audio', async (t) => {
    let ffmpeg = config.ffmpegPath;
    if (!ffmpeg) {
        try { ffmpeg = require('ffmpeg-static'); } catch { /* optional dependency */ }
    }
    if (spawnSync(ffmpeg || 'ffmpeg', ['-version'], { windowsHide: true }).error?.code === 'ENOENT') {
        return t.skip('FFmpeg is unavailable');
    }
    const file = path.join(__dirname, 'fixtures', 'ignite-sample.wav');
    const first = await renderWaveform(file, 0, 1);
    const wider = await renderWaveform(file, 0, 1.3);
    const shifted = await renderWaveform(file, 0.3, 1.3);
    for (const png of [first, wider, shifted]) {
        assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal(png.readUInt32BE(16), 1200);
        assert.equal(png.readUInt32BE(20), 140);
    }
    assert.notDeepEqual(first, wider);
    assert.notDeepEqual(wider, shifted);
});
