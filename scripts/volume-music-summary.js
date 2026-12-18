'use strict';

// Summarize five paired Discord receiver runs per music sample.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const captures = path.join(root, 'data', 'volume-captures');
const sources = {
    music_violin: 'jazz-violin.ogg',
    music_piano: 'brahms-waltz.ogg',
};

function percentile(values, fraction) {
    const ordered = [...values].sort((a, b) => a - b);
    return ordered[Math.max(0, Math.ceil(ordered.length * fraction) - 1)];
}

async function summarize(name, filename) {
    const sample = await fs.readFile(path.join(root, 'data', 'volume-sources', filename));
    const runs = [];
    for (let repetition = 1; repetition <= 5; repetition++) {
        const prefix = `${name}-r${repetition}`;
        const comparison = JSON.parse(await fs.readFile(path.join(captures, `${prefix}-comparison.json`)));
        const sender = {};
        const receiver = {};
        for (const mode of ['control', 'candidate']) {
            sender[mode] = JSON.parse(await fs.readFile(path.join(captures, `${prefix}-${mode}-sender.json`))).results[0];
            receiver[mode] = JSON.parse(await fs.readFile(path.join(captures, `${prefix}-${mode}.wav.json`)));
        }
        runs.push({ repetition, comparison, sender: Object.fromEntries(['control', 'candidate'].map((mode) => [mode, {
            playbackDurationMs: sender[mode].playbackDurationMs,
            nodeCpuMs: sender[mode].nodeCpuMs,
            ffmpegCpuMs: sender[mode].ffmpegCpuMs,
            nodeRssMb: sender[mode].nodeRssMb,
        }])), receiverSeconds: Object.fromEntries(['control', 'candidate'].map((mode) => [mode, receiver[mode].pcmBytes / 192000])) });
    }
    const metrics = {};
    for (const mode of ['control', 'candidate']) {
        const values = (field) => runs.map((run) => Number(run.comparison[mode][field]));
        const senderValues = (field) => runs.map((run) => run.sender[mode][field]);
        metrics[mode] = {
            lufsMedian: percentile(values('lufsI'), 0.5),
            lufsMin: Math.min(...values('lufsI')),
            lufsMax: Math.max(...values('lufsI')),
            truePeakMaxDbtp: Math.max(...values('truePeakDbtp')),
            lraMedian: percentile(values('lraLu'), 0.5),
            firstPacketP50Ms: percentile(values('ttfaReceivedMs'), 0.5),
            firstPacketP95Ms: percentile(values('ttfaReceivedMs'), 0.95),
            ffmpegCpuP95Ms: percentile(senderValues('ffmpegCpuMs'), 0.95),
            nodeCpuP95Ms: percentile(senderValues('nodeCpuMs'), 0.95),
            gapsOver500Ms: values('gapsOver500Ms').reduce((a, b) => a + b, 0),
            decodeErrors: values('decodeErrors').reduce((a, b) => a + b, 0),
            minReceivedSeconds: Math.min(...runs.map((run) => run.receiverSeconds[mode])),
        };
    }
    return { sourceSha256: crypto.createHash('sha256').update(sample).digest('hex'), metrics, runs };
}

async function main() {
    const results = {};
    for (const [name, file] of Object.entries(sources)) results[name] = await summarize(name, file);
    process.stdout.write(`${JSON.stringify({ measuredAt: new Date().toISOString(), results }, null, 2)}\n`);
}

main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
