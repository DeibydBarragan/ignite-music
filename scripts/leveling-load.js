'use strict';

// Four simulated live stereo decoders feeding the same Opus encoder as voice.
// Report process CPU (including the encoder), not Discord network latency.
const { PassThrough } = require('node:stream');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { performance } = require('node:perf_hooks');
const { opus } = require('prism-media');
const { PcmLeveler } = require('../src/music/pcm-leveler');

const chunks = Array.from({ length: 50 }, (_, index) => {
    const frame = Buffer.alloc(3840);
    for (let i = 0; i < 960; i++) {
        const t = (index * 960 + i) * Math.PI / 24000;
        frame.writeInt16LE(9500 * Math.sin(997 * t), 4 * i);
        frame.writeInt16LE(4200 * Math.sin(400 * t), 4 * i + 2);
    }
    return frame;
});

async function run(enabled, seconds) {
    const encoders = Array.from({ length: 4 }, () => {
        const source = enabled ? new PcmLeveler() : new PassThrough();
        const encoder = source.pipe(new opus.Encoder({ rate: 48000, channels: 2, frameSize: 960 }));
        const row = { source, packets: 0, first: null, last: null, gap: 0, done: once(encoder, 'end') };
        encoder.on('data', () => {
            const now = performance.now();
            row.packets++;
            row.first ??= now;
            if (row.last) row.gap = Math.max(row.gap, now - row.last);
            row.last = now;
        });
        return row;
    });
    const start = performance.now();
    const cpu = process.cpuUsage();
    for (let i = 0; i < seconds * 50; i++) {
        for (const row of encoders) row.source.write(chunks[i % 50]);
        await wait(Math.max(0, start + (i + 1) * 20 - performance.now()));
    }
    for (const row of encoders) row.source.end();
    await Promise.all(encoders.map(row => row.done));
    const usage = process.cpuUsage(cpu);
    return {
        enabled, seconds, streams: encoders.length, cpuMs: Math.round((usage.user + usage.system) / 1000),
        rssMb: Math.round(process.memoryUsage().rss / 1048576),
        minPackets: Math.min(...encoders.map(row => row.packets)),
        firstPacketMs: Math.round(Math.max(...encoders.map(row => row.first - start))),
        maxGapMs: Math.round(Math.max(...encoders.map(row => row.gap))),
    };
}

async function main() {
    await run(true, 2);
    const results = [];
    for (const enabled of [false, true, true, false]) results.push(await run(enabled, 15));
    process.stdout.write(JSON.stringify(results, null, 2) + '\n');
}

main().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
