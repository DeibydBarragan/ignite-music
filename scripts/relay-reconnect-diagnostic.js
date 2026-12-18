'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:http');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ignite-relay-reconnect-'));
process.env.DATA_DIR = dir;
const { StreamRelay } = require('../src/music/relay');
const ffmpeg = require('ffmpeg-static');

async function makeSource() {
    const file = path.join(dir, 'source.mp3');
    const child = spawn(ffmpeg, ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000:duration=12', '-c:a', 'libmp3lame', '-b:a', '128k', file], { windowsHide: true });
    const [code] = await once(child, 'close');
    if (code !== 0) throw new Error(`source encoder exited ${code}`);
    return fsp.readFile(file);
}

async function decode(url, seekable) {
    const args = ['-hide_banner', '-v', 'error'];
    if (seekable === 0) args.push('-seekable', '0');
    args.push('-i', url, '-ac', '2', '-ar', '48000', '-f', 's16le', 'pipe:1');
    const child = spawn(ffmpeg, args, { windowsHide: true });
    let pcmBytes = 0;
    let stderr = '';
    child.stdout.on('data', (chunk) => { pcmBytes += chunk.length; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const [code] = await once(child, 'close');
    return { code, pcmBytes, error: stderr.slice(-160) };
}

async function main() {
    const source = await makeSource();
    const attempts = new Map();
    const requests = [];
    const server = createServer((req, res) => {
        const id = new URL(req.url, 'http://localhost').pathname.slice(1);
        if (!['default', 'noseek'].includes(id)) return res.writeHead(404).end();
        const range = /^bytes=(\d+)-$/.exec(req.headers.range || '');
        const start = range ? Number(range[1]) : 0;
        const status = start > 0 ? 206 : 200;
        const headers = { 'content-type': 'audio/mpeg', 'content-length': String(source.length - start), 'accept-ranges': 'bytes' };
        if (status === 206) headers['content-range'] = `bytes ${start}-${source.length - 1}/${source.length}`;
        res.writeHead(status, headers);
        const request = { id, method: req.method, start, status, cut: false };
        requests.push(request);
        if (req.method === 'HEAD') return res.end();
        const count = (attempts.get(id) || 0) + 1;
        attempts.set(id, count);
        if (count === 2 && start === 0) {
            const end = Math.min(32_768, source.length);
            res.write(source.subarray(0, end), () => { request.cut = true; res.destroy(); });
        } else {
            res.end(source.subarray(start));
        }
    });
    const relay = new StreamRelay({ dir: path.join(dir, 'relay') });
    try {
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const results = [];
        for (const [id, seekable] of [['default', null], ['noseek', 0]]) {
            const url = `http://127.0.0.1:${server.address().port}/${id}`;
            const relayUrl = await relay.register({ url });
            let warmError = null;
            try { await relay.warm(relayUrl, { timeoutMs: 12_000 }); } catch (error) { warmError = error.message; }
            const decoded = warmError ? null : await decode(relayUrl, seekable);
            results.push({ seekable, warmError, decoded, requests: requests.filter((req) => req.id === id) });
        }
        process.stdout.write(`${JSON.stringify({ sourceBytes: source.length, results })}\n`);
    } finally {
        relay.close();
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await fsp.rm(dir, { recursive: true, force: true });
    }
}

main().catch((error) => { process.stderr.write(`diagnostic failed: ${error.code || error.name}\n`); process.exitCode = 1; });
