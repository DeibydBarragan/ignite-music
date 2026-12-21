'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough, Readable } = require('node:stream');
const { buffer } = require('node:stream/consumers');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { DisTubeStream } = require('distube');
const { PcmLeveler } = require('../src/music/pcm-leveler');
const { installPlaybackLeveling, levelStream } = require('../src/music/playback-leveling');

function tone(amplitude, seconds = 2) {
    const samples = new Int16Array(48000 * seconds * 2);
    for (let i = 0; i < samples.length; i += 2) {
        samples[i] = Math.round(amplitude * Math.sin(i * Math.PI * 997 / 48000));
        samples[i + 1] = -samples[i];
    }
    return Buffer.from(samples.buffer);
}
async function processChunks(chunks) {
    const volume = Object.assign(new PassThrough(), { vol: 1 });
    const stream = { stream: volume };
    assert.ok(levelStream(stream));
    Readable.from(chunks).pipe(stream.stream);
    return buffer(volume);
}

test('whole-track gain targets the same integrated loudness, with linked channels', async () => {
    for (const amplitude of [800, 5000, 30000]) {
        const output = await processChunks([tone(amplitude)]);
        let power = 0;
        for (let i = output.length / 2; i < output.length; i += 4) {
            const left = output.readInt16LE(i);
            assert.equal(left + output.readInt16LE(i + 2), 0);
            power += left ** 2;
        }
        const rms = Math.sqrt(power / 48000);
        const lufs = 20 * Math.log10(rms / 32768) + 3;
        assert.ok(Math.abs(lufs + 16) < 0.5, String(lufs));
    }
});

test('PCM chunk boundaries preserve stereo alignment, silence and partial final blocks', async () => {
    const input = Buffer.concat([Buffer.alloc(48000), tone(10000), Buffer.alloc(396)]);
    const parts = [];
    for (let offset = 0; offset < input.length; offset += 1379) parts.push(input.subarray(offset, offset + 1379));
    const output = await processChunks(parts);
    assert.deepEqual(output, await processChunks([input]));
    assert.equal(output.length, input.length);
    assert.deepEqual(output.subarray(0, 48000), Buffer.alloc(48000));
    assert.deepEqual(await processChunks([Buffer.alloc(4001)]), Buffer.alloc(4000));
});

test('writes one batch per decoder chunk and flushes the final lookahead without losing frames', async () => {
    const stream = new PcmLeveler();
    const chunks = [];
    stream.on('data', data => chunks.push(data.length));
    const ended = once(stream, 'end');
    stream.write(Buffer.alloc(1920));
    assert.deepEqual(chunks, []);
    stream.write(Buffer.alloc(19200));
    assert.deepEqual(chunks, [19200]);
    stream.end(Buffer.alloc(7));
    await ended;
    assert.deepEqual(chunks, [19200, 1924]);
});

test('abrupt full-scale signal after quiet intro stays within the sample ceiling', async () => {
    const input = Buffer.concat([tone(500), tone(32767)]);
    input.writeInt16LE(-32768, 384000);
    const output = await processChunks([input]);
    for (let i = 0; i < output.length; i += 2) assert.ok(Math.abs(output.readInt16LE(i)) <= 22610);
});

test('a queue installs one leveler per track before manual volume, including reused voice', async () => {
    const voice = { play(item) { assert.equal(this, voice); return item; } };
    assert.equal(installPlaybackLeveling({}), false);
    assert.ok(installPlaybackLeveling({ voice }));
    assert.ok(installPlaybackLeveling({ voice }));
    for (const vol of [0, 0.25, 1]) {
        const original = Object.assign(new PassThrough(), { vol: 1 });
        const item = { stream: original };
        assert.equal(voice.play(item), item);
        assert.equal(levelStream(item), false);
        assert.notEqual(item.stream, original);
        item.stream.vol = vol;
        assert.equal(original.vol, vol);
        const result = buffer(original);
        item.stream.end(tone(1000, 1));
        assert.deepEqual(await result, await processChunks([tone(1000, 1)]));
    }
});

test('queue initialization honors the default and opt-out without overriding the volume setting', () => {
    const probe = `
        const { EventEmitter } = require('node:events');
        const { bindDisTubeEvents } = require('./src/music/events');
        const { PassThrough } = require('node:stream');
        const { PcmLeveler } = require('./src/music/pcm-leveler');
        const distube = new EventEmitter();
        bindDisTubeEvents({ distube, client: {}, state: () => ({}) });
        const queue = { voice: { play: item => { const active = item.stream instanceof PcmLeveler; item.stream.destroy(); return active; } }, songs:[{isLive:true}] };
        distube.emit('initQueue', queue);
        const active = queue.voice.play({ stream: Object.assign(new PassThrough(), { vol: 1 }) });
        require('node:assert/strict').equal(queue.volume, 41);
        require('node:assert/strict').equal(active, process.env.EXPECT_ACTIVE === 'true');
    `;
    for (const [flag, active] of [['', 'true'], ['false', 'false'], ['true', 'true']]) {
        execFileSync(process.execPath, ['-e', probe], {
            cwd: require('node:path').resolve(__dirname, '..'),
            env: { ...process.env, DEFAULT_VOLUME: '41', PLAYBACK_LEVELING: flag, EXPERIMENTAL_PLAYBACK_LEVELING: '', EXPECT_ACTIVE: active },
            windowsHide: true, timeout: 30000,
        });
    }
});

test('real DisTube v5 stream keeps volume and tears down both stages on skip', async () => {
    const stream = new DisTubeStream('https://example.com/test.ogg', {
        ffmpeg: { path: 'ffmpeg', args: { global: {}, input: {}, output: {} } },
    });
    const original = stream.stream;
    const closed = once(original, 'close');
    assert.ok(levelStream(stream));
    stream.setVolume(0.4);
    assert.equal(original.vol, 0.4);
    stream.kill();
    await closed;
    assert.ok(stream.stream.destroyed);
});
