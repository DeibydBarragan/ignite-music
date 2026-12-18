'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { performance } = require('node:perf_hooks');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ignite-stream-diagnostic-'));
process.env.DATA_DIR = dir;
const { StreamRelay } = require('../src/music/relay');
const ffmpeg = require('ffmpeg-static');

async function main() {
    const sourceFile = path.join(dir, 'live.mp3');
    const encoder = spawn(ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000:duration=12', '-c:a', 'libmp3lame', '-b:a', '128k', sourceFile], { windowsHide: true });
    const [encoderCode] = await once(encoder, 'close');
    if (encoderCode !== 0) throw new Error(`MP3 encoder exited ${encoderCode}`);
    const sourceBytes = await fsp.readFile(sourceFile);
    let sourceRequests = 0;
    const server = createServer((req, res) => {
        if (req.url !== '/live.mp3') return res.writeHead(404).end();
        sourceRequests++;
        res.writeHead(200, { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' });
        if (req.method === 'HEAD') return res.end();
        let offset = 0;
        const sendTimer = setInterval(() => {
            if (offset >= sourceBytes.length) { clearInterval(sendTimer); res.end(); return; }
            const end = Math.min(sourceBytes.length, offset + 2048);
            res.write(sourceBytes.subarray(offset, end));
            offset = end;
        }, 60);
        res.once('close', () => clearInterval(sendTimer));
    });
    const relay = new StreamRelay({ dir: path.join(dir, 'relay') });
    try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const results = [];
        for (const seekable of [null, 0]) {
            const requestsBefore = sourceRequests;
            const url = await relay.register({ url: `http://127.0.0.1:${server.address().port}/live.mp3` });
            const started = performance.now();
            await relay.warm(url, { timeoutMs: 18_000 });
            const warmMs = performance.now() - started;
            const args = ['-hide_banner', '-v', 'error'];
            if (seekable === 0) args.push('-seekable', '0');
            args.push('-i', url, '-ac', '2', '-ar', '48000', '-f', 's16le', 'pipe:1');
            const child = spawn(ffmpeg, args, { windowsHide: true });
            let pcmBytes = 0;
            let firstPcmMs = null;
            let lastDataAt = null;
            let maxChunkGapMs = 0;
            let stderr = '';
            const decodeStart = performance.now();
            child.stdout.on('data', (chunk) => {
                const now = performance.now();
                pcmBytes += chunk.length;
                if (firstPcmMs === null) firstPcmMs = now - decodeStart;
                if (lastDataAt !== null) maxChunkGapMs = Math.max(maxChunkGapMs, now - lastDataAt);
                lastDataAt = now;
            });
            child.stderr.on('data', (chunk) => { stderr += chunk; });
            const [code] = await once(child, 'close');
            results.push({ seekable, warmMs, firstPcmMs, decodeMs: performance.now() - decodeStart, pcmBytes, maxChunkGapMs, sourceRequests: sourceRequests - requestsBefore, code, error: stderr.slice(-180) });
        }
        process.stdout.write(`${JSON.stringify({ sourceRequests, results })}\n`);
    } finally {
        relay.close();
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await fsp.rm(dir, { recursive: true, force: true });
    }
}

main().catch((error) => { process.stderr.write(`diagnostic failed: ${error.code || error.name}\n`); process.exitCode = 1; });
