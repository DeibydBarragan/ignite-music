'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ignite-relay-format-'));
process.env.DATA_DIR = dir;
const { StreamRelay } = require('../src/music/relay');
const ffmpeg = require('ffmpeg-static');

async function run(args, collect = false) {
    const child = spawn(ffmpeg, ['-hide_banner', '-v', 'error', ...args], { windowsHide: true });
    let bytes = 0;
    let stderr = '';
    child.stdout.on('data', (data) => { bytes += data.length; });
    child.stderr.on('data', (data) => { stderr += data; });
    const [code] = await once(child, 'close');
    if (code !== 0) throw new Error(stderr || `ffmpeg exited ${code}`);
    return collect ? bytes : null;
}

async function main() {
    const files = new Map();
    for (const [ext, codec] of [['wav', 'pcm_s16le'], ['mp3', 'libmp3lame']]) {
        const file = path.join(dir, `normal.${ext}`);
        await run(['-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000:duration=4', '-c:a', codec, file]);
        files.set(`/normal.${ext}`, file);
    }
    const server = createServer((req, res) => {
        const file = files.get(new URL(req.url, 'http://localhost').pathname);
        if (!file) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': file.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg', 'content-length': fs.statSync(file).size });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(file).pipe(res);
    });
    const relay = new StreamRelay({ dir: path.join(dir, 'relay') });
    try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const results = [];
        for (const ext of ['wav', 'mp3']) {
            const url = `http://127.0.0.1:${server.address().port}/normal.${ext}`;
            for (const seekable of [null, 0]) {
                for (const offsetSeconds of [0, 1]) {
                const relayUrl = await relay.register({ url });
                await relay.warm(relayUrl);
                const requests = [];
                const onRequest = (req, res) => {
                    const request = { range: req.headers.range || null, status: null };
                    requests.push(request);
                    res.on('finish', () => { request.status = res.statusCode; });
                };
                relay.server.on('request', onRequest);
                const input = seekable === 0 ? ['-seekable', '0'] : [];
                const output = offsetSeconds ? ['-ss', String(offsetSeconds)] : [];
                const bytes = await run([...input, '-i', relayUrl, '-ac', '2', '-ar', '48000', ...output, '-f', 's16le', 'pipe:1'], true);
                relay.server.off('request', onRequest);
                const entry = [...relay.entries.values()].find((item) => item.url === url);
                results.push({ ext, seekable, offsetSeconds, sourceBytes: fs.statSync(files.get(`/normal.${ext}`)).size, downloadBytes: entry?.activeDownload?.size ?? null, requests, pcmBytes: bytes, expectedPcmBytes: (4 - offsetSeconds) * 48000 * 2 * 2 });
                }
            }
        }
        process.stdout.write(`${JSON.stringify({ results })}\n`);
    } finally {
        relay.close();
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await fsp.rm(dir, { recursive: true, force: true });
    }
}

main().catch((error) => { process.stderr.write(`diagnostic failed: ${error.code || error.name}\n`); process.exitCode = 1; });
