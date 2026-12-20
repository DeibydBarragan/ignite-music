'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const config = require('../config');
const ytdlp = require('./ytdlp');
const { Semaphore, TTLCache } = require('../core/cache');

const VIDEO_ID = /^[\w-]{11}$/;
const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_BYTES = 300 * 1024 * 1024;
const CACHE_DIR = path.join(os.tmpdir(), 'ignite-youtube-audio-cache');
let active = 0;
let cachedBytes = 0;
const cache = new Map();
const inFlight = new Map();
const videoInfo = new TTLCache({ ttlMs: CACHE_TTL_MS, maxSize: 256 });
const jobs = new Semaphore(2);

function sourceUrl(id) {
    if (typeof id !== 'string' || !VIDEO_ID.test(id)) throw new Error('ID de video inválido.');
    return `https://www.youtube.com/watch?v=${id}`;
}

function ffmpegPath() {
    if (config.ffmpegPath) return config.ffmpegPath;
    try { return require('ffmpeg-static') || 'ffmpeg'; } catch { return 'ffmpeg'; }
}

function run(command, args, timeoutMs, capture = false) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', capture ? 'pipe' : 'ignore', 'pipe'] });
        const chunks = [];
        let stderr = '';
        const timer = setTimeout(() => child.kill(), timeoutMs);
        child.stdout?.on('data', (chunk) => chunks.push(chunk));
        child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
        child.on('error', (error) => { clearTimeout(timer); reject(error); });
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(Buffer.concat(chunks));
            else reject(new Error(ytdlp.cleanError(stderr)));
        });
    });
}

async function metadata(id) {
    sourceUrl(id);
    const cached = cache.get(id);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
        cached.at = Date.now();
        return cached.value;
    }
    return videoInfo.wrap(id, () => loadMetadata(id));
}

async function loadMetadata(id) {
    const info = await ytdlp.runJson(sourceUrl(id), ['--no-playlist', '--skip-download', '-f', 'bestaudio/best'], {
        proxy: ytdlp.proxyFor(id), priority: 'low', timeoutMs: 30000,
    });
    if (!Number.isFinite(info.duration) || info.duration < 1 || info.is_live) {
        throw new Error('El video no tiene una duración válida.');
    }
    return {
        title: String(info.title || 'Video de YouTube'),
        artist: String(info.uploader || 'YouTube'),
        duration: info.duration,
    };
}

async function prepare(videoId) {
    sourceUrl(videoId);
    for (const [id, value] of cache) {
        if (value.file && Date.now() - value.at >= CACHE_TTL_MS) {
            await fs.rm(value.file, { force: true });
            cachedBytes -= value.size;
            cache.delete(id);
        }
    }
    const entry = cache.get(videoId);
    if (entry?.file && Date.now() - entry.at < CACHE_TTL_MS) {
        entry.at = Date.now();
        return { duration: entry.value.duration, cached: true };
    }
    if (inFlight.has(videoId)) return inFlight.get(videoId);
    const task = jobs.run(async () => {
        const info = await metadata(videoId);
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ignite-youtube-source-'));
        try {
            await run(ytdlp.binary, [
                ...ytdlp.baseArgs({ proxy: ytdlp.proxyFor(videoId) }),
                '--no-playlist', '--max-filesize', '100M', '-f', 'bestaudio/best',
                '-o', path.join(dir, 'source.%(ext)s'), '--', sourceUrl(videoId),
            ], 90000);
            const files = await fs.readdir(dir);
            const source = files.find((file) => file.startsWith('source.') && !file.endsWith('.part'));
            if (!source) throw new Error('No se pudo descargar el audio.');
            const sourcePath = path.join(dir, source);
            const stat = await fs.stat(sourcePath);
            if (stat.size > 100 * 1024 * 1024 || stat.size > CACHE_MAX_BYTES) throw new Error('El audio fuente supera el límite de caché.');
            await fs.mkdir(CACHE_DIR, { recursive: true });
            while (cachedBytes + stat.size > CACHE_MAX_BYTES && cache.size) {
                const oldest = [...cache.entries()].filter(([, value]) => value.file).sort((a, b) => a[1].at - b[1].at)[0];
                if (!oldest) break;
                await fs.rm(oldest[1].file, { force: true });
                cachedBytes -= oldest[1].size;
                cache.delete(oldest[0]);
            }
            const file = path.join(CACHE_DIR, `${videoId}-${Date.now()}.${path.extname(source).slice(1) || 'audio'}`);
            await fs.copyFile(sourcePath, file);
            const previous = cache.get(videoId);
            if (previous?.file) {
                await fs.rm(previous.file, { force: true });
                cachedBytes -= previous.size;
            }
            cache.set(videoId, { ...previous, file, size: stat.size, at: Date.now(), value: info });
            cachedBytes += stat.size;
            return { duration: info.duration, cached: false };
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    }, { timeoutMs: 30000 });
    inFlight.set(videoId, task);
    try { return await task; } finally { inFlight.delete(videoId); }
}

async function preview({ videoId, startSeconds, endSeconds, effect }) {
    const filter = require('./clip-effects').clipFilter(effect);
    if (active >= 2) throw new Error('Hay demasiadas vistas previas en curso.');
    active += 1;
    let tempDir;
    try {
        const info = await metadata(videoId);
        const start = Number(startSeconds);
        const end = Number(endSeconds);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > info.duration || end - start < 1 || end - start > 30) {
            throw new Error('El fragmento debe durar entre 1 y 30 segundos y estar dentro del video.');
        }
        await prepare(videoId);
        const source = cache.get(videoId)?.file;
        if (!source) throw new Error('No se pudo preparar el audio.');
        tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ignite-clip-'));
        const output = path.join(tempDir, 'clip.mp3');
        await run(ffmpegPath(), [
            '-y', '-ss', String(start), '-t', String(end - start), '-i', source, '-t', '30',
            '-vn', '-af', filter, '-ar', '48000', '-c:a', 'libmp3lame', '-b:a', '128k', output,
        ], 30000);
        const audio = await fs.readFile(output);
        if (audio.length > 5 * 1024 * 1024) throw new Error('El clip supera 5 MB.');
        return audio;
    } finally {
        active -= 1;
        if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
    }
}

async function waveform({ videoId, startSeconds, endSeconds }) {
    const start = Number(startSeconds);
    const end = Number(endSeconds);
    if (![startSeconds, endSeconds].every(v => typeof v === 'number' || (typeof v === 'string' && v.trim()))
        || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 1 || end > start + 60) {
        throw new Error('El rango de la forma de onda no es válido.');
    }
    const info = await metadata(videoId);
    if (end > info.duration) throw new Error('El rango de la forma de onda no es válido.');
    await prepare(videoId);
    const source = cache.get(videoId)?.file;
    if (!source) throw new Error('No se pudo preparar el audio.');
    return jobs.run(() => renderWaveform(source, start, end), { timeoutMs: 15000 });
}

async function renderWaveform(source, start, end) {
    // showwavespic emits a single frame at EOF, so limit the input before filtering.
    const image = await run(ffmpegPath(), [
        '-v', 'error', '-ss', String(start), '-t', String(end - start), '-i', source,
        '-filter_complex', '[0:a:0]aformat=channel_layouts=mono,showwavespic=s=1200x140:filter=peak:draw=full:scale=sqrt:colors=0x20d66b[wave]',
        '-map', '[wave]', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1',
    ], 15000, true);
    if (image.length < 24 || image.readUInt32BE(0) !== 0x89504e47) throw new Error('No se pudo generar la forma de onda.');
    return image;
}

module.exports = { metadata, prepare, preview, waveform, renderWaveform };
