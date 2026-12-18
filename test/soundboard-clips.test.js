'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
require('./helpers');
const { renderWaveform, waveform } = require('../src/music/soundboard-clips');
const config = require('../src/config');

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
