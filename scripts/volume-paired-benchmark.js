'use strict';

// Pair sender telemetry with an independent Discord voice receiver.
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const dotenv = require('dotenv');
const config = require('../src/config');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(root, 'data', 'volume-captures');
const tokensFile = process.env.BENCH_TOKENS_FILE;
const caseName = process.argv[2] || process.env.BENCH_CASE || 'normal';
const repetition = Number(process.argv[3] || 1);
const sampleFile = { music_violin: 'jazz-violin.ogg', music_piano: 'brahms-waltz.ogg' }[caseName];
const prefix = `${caseName}-r${repetition}`;

function botId(token) {
    try { return Buffer.from(token.split('.')[0], 'base64url').toString('utf8'); } catch { return null; }
}

function run(script, args, env) {
    const child = spawn(process.execPath, [path.join(__dirname, script), ...args], {
        cwd: root, env: { ...process.env, ...env }, windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const done = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`${script} exited ${code}: ${stderr.slice(-400)}`)));
    });
    return { child, done, get output() { return stdout; } };
}

async function waitReady(receiver) {
    if (receiver.output.includes('READY\n')) return;
    await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error('Receiver READY timeout')), 40_000);
        const onData = () => { if (receiver.output.includes('READY\n')) finish(); };
        function finish(error) {
            clearTimeout(timer);
            receiver.child.stdout.off('data', onData);
            if (error) reject(error);
            else resolve();
        }
        receiver.child.stdout.on('data', onData);
        receiver.done.then(() => finish(new Error('Receiver exited before READY')), finish);
        onData();
    });
}

async function capture(label, token) {
    const wav = path.join(outputDir, `${prefix}-${label}.wav`);
    const senderFile = path.join(outputDir, `${prefix}-${label}-sender.json`);
    const receiver = run('discord-receiver-capture.js', [wav], {
        VOLUME_CAPTURE_BOT_TOKEN: token, BENCH_CAPTURE_SECONDS: sampleFile ? '33' : caseName === 'youtube' ? '22' : '9',
    });
    try {
        await waitReady(receiver);
        const sender = run('discord-volume-probe.js', [], {
            BENCH_CASE: caseName, BENCH_RELAY: '1', BENCH_RECEIVER_PRESENT: '1', BENCH_RECEIVER_ID: botId(token),
            BENCH_CANDIDATE: label === 'candidate' || process.env.BENCH_COMPARE_INTRO === '1' ? '1' : '0',
            BENCH_TRIM_INTRO: label === 'candidate' && process.env.BENCH_COMPARE_INTRO === '1' ? '1' : '0',
            BENCH_YOUTUBE: caseName === 'youtube' ? '1' : '0',
            BENCH_MUSIC_FILE: sampleFile ? path.join(root, 'data', 'volume-sources', sampleFile) : '',
        });
        const raw = await sender.done;
        const start = raw.indexOf('{\n  "observedAt"');
        if (start < 0) throw new Error('Sender produced no result JSON');
        const result = JSON.parse(raw.slice(start));
        await fs.writeFile(senderFile, `${JSON.stringify(result, null, 2)}\n`);
        await receiver.done;
        return { wav, senderFile };
    } finally {
        if (receiver.child.exitCode === null) receiver.child.kill();
    }
}

async function main() {
    if (!config.discord.token || !config.discord.clientId || !config.discord.guildId) throw new Error('Official bot config is incomplete');
    if (!['quiet', 'normal', 'loud', 'leading_silence', 'track_contrast', 'youtube', 'music_violin', 'music_piano'].includes(caseName)) throw new Error('Unsupported BENCH_CASE');
    if (!Number.isInteger(repetition) || repetition < 1 || repetition > 100) throw new Error('Invalid repetition');
    let token = process.env.VOLUME_CAPTURE_BOT_TOKEN;
    if (!token && tokensFile) {
        const tokens = dotenv.parse(await fs.readFile(tokensFile));
        token = tokens[process.env.BENCH_TOKEN_KEY || 'VOLUME_CAPTURE_BOT_TOKEN'];
    }
    if (!token || !/^\d{17,20}$/.test(botId(token)) || botId(token) === config.discord.clientId) {
        throw new Error('A distinct test bot token is required');
    }
    await fs.mkdir(outputDir, { recursive: true });
    const control = await capture('control', token);
    const candidate = await capture('candidate', token);
    const compare = run('volume-compare-captures.js', [control.wav, control.senderFile, candidate.wav, candidate.senderFile], { BENCH_CASE: caseName });
    const comparison = await compare.done;
    await fs.writeFile(path.join(outputDir, `${prefix}-comparison.json`), comparison);
    process.stdout.write(comparison);
}

main().catch((error) => { process.stderr.write(`paired benchmark failed: ${error.message}\n`); process.exitCode = 1; });
