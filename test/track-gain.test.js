'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { buffer } = require('node:stream/consumers');
const { once } = require('node:events');
const { levelStream, isLeveled } = require('../src/music/playback-leveling');
const { TrackLoudness } = require('../src/music/track-loudness');
const { bufferTrack } = require('../src/music/track-buffer');
const { PcmLeveler } = require('../src/music/pcm-leveler');

function tone(amplitude, seconds = 1) {
    const samples = new Int16Array(96000 * seconds);
    for (let i = 0; i < samples.length; i += 2) {
        samples[i] = Math.round(amplitude * Math.sin(i * Math.PI / 48));
        samples[i + 1] = -samples[i];
    }
    return Buffer.from(samples.buffer);
}

function open(song, seekTime = 0) {
    const volume = Object.assign(new PassThrough(), { vol: 1 });
    const item = { stream: volume, seekTime };
    assert.ok(levelStream(item, { songs:[song] }));
    return { item, input:item.stream, volume };
}

test('the intro, chorus and outro get one multiplier from the whole track', async () => {
    const intro = tone(600);
    const chorus = tone(18000);
    const input = Buffer.concat([intro, chorus, intro]);
    const meter = new TrackLoudness();
    for (let pos = 0; pos < input.length; pos += 1013) meter.add(input.subarray(pos, pos + 1013));
    const gain = meter.gain();
    assert.ok(gain < 0.5 && gain > 0.2);
    const stream = open({ duration:3 });
    const result = buffer(stream.volume);
    stream.input.write(intro);
    assert.equal(stream.volume.readableLength, 0);
    stream.input.end(Buffer.concat([chorus, intro]));
    const output = await result;
    assert.ok(isLeveled(stream.item));
    assert.equal(output.length, input.length);
    for (let i = 0; i < input.length; i += 2) {
        assert.equal(output.readInt16LE(i), Math.trunc(input.readInt16LE(i) * gain) || 0);
    }
});

test('a seek uses the original gain and the next YouTube play uses a cached measurement', async () => {
    const song = { source:'spotify', stream:{song:{id:'abcdefghijk', source:'youtube', duration:2}} };
    const full = open(song);
    const done = buffer(full.volume);
    full.input.end(Buffer.concat([tone(9000), tone(600)]));
    const output = await done;
    const seek = open(song, 1);
    const tail = buffer(seek.volume);
    seek.input.end(tone(600));
    assert.deepEqual(await tail, output.subarray(192000));
    const repeat = open({ ...song.stream.song });
    assert.ok(isLeveled(repeat.item));
    repeat.input.destroy();
});

test('live audio, long inputs, and unmeasured seeks do not wait or boost quiet parts', async () => {
    for (const [song, seek] of [[{isLive:true},0], [{stream:{song:{isLive:true}}},0], [{duration:3600},0], [{duration:30},10]]) {
        const stream = open(song, seek);
        const result = buffer(stream.volume);
        const audio = tone(1500);
        stream.input.write(audio.subarray(0, 3840));
        assert.equal(stream.volume.readableLength, 1920);
        stream.input.end(audio.subarray(3840));
        assert.deepEqual(await result, audio);
        assert.equal(isLeveled(stream.item), false);
    }
});

test('partial download cannot poison the gain cache', async () => {
    const song = { source:'youtube', id:'short-source', duration:90 };
    const stream = open(song);
    const result = buffer(stream.volume);
    stream.input.end(tone(500));
    assert.deepEqual(await result, tone(500));
    assert.equal(isLeveled(stream.item), false);
    const next = open({ ...song });
    assert.equal(isLeveled(next.item), false);
    next.input.destroy();
});

test('slow source plays buffered bytes exactly once, only learns a gain for later', { timeout:5000 }, async () => {
    const volume = new PassThrough();
    let gain;
    const input = bufferTrack(volume, {
        timeoutMs:20, complete: seconds => seconds === 2, decide: value => assert.equal(value, null),
        remember: value => { gain = value; },
    });
    const prefix = tone(500);
    const ready = once(volume, 'readable');
    input.write(prefix);
    await ready;
    assert.equal(gain, undefined);
    const result = buffer(volume);
    input.end(tone(10000));
    assert.deepEqual(await result, Buffer.concat([prefix, tone(10000)]));
    assert.ok(gain < 1);
});

test('storage limit replays all bytes and never uses a partial gain', async () => {
    const output = new PassThrough();
    const result = buffer(output);
    const input = bufferTrack(output, { maxBytes: 10, decide:value => assert.equal(value, null) });
    input.end(tone(400));
    assert.deepEqual(await result, tone(400));
});

test('peak protection reacts to peaks only and gain cannot change mid-track', async () => {
    const limiter = new PcmLeveler(2);
    const result = buffer(limiter);
    limiter.write(tone(1200));
    assert.throws(() => limiter.setGain(0.5), /locked/);
    limiter.end(Buffer.concat([tone(30000), tone(1200)]));
    const audio = await result;
    for (let i = 0; i < audio.length; i += 2) assert.ok(Math.abs(audio.readInt16LE(i)) <= 22610);
    assert.equal(audio.readInt16LE(48), 2400);
    assert.equal(audio.readInt16LE(192000 * 2 + 96000 + 48), 2400);
});

test('skip tears down a buffered song even after the decoder has ended', { timeout:5000 }, async () => {
    const { input, volume } = open({ duration:3 });
    const ready = once(volume, 'readable');
    input.end(tone(4000, 3));
    await ready;
    assert.ok(input.readableEnded);
    const close = once(volume, 'close');
    input.destroy();
    await close;
});
