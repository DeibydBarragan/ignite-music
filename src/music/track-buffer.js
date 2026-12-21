'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { PassThrough, Readable } = require('node:stream');
const { TrackLoudness } = require('./track-loudness');
const log = require('../core/logger').createLogger('track-buffer');

const BYTES_PER_SECOND = 48000 * 4;
const MAX_SECONDS = 30 * 60;
const MAX_STORAGE = 768 * 1024 * 1024;
let reserved = 0;

async function* replay(handle, size) {
    for (let offset = 0; offset < size;) {
        const block = Buffer.allocUnsafe(Math.min(65536, size - offset));
        const { bytesRead } = await handle.read(block, 0, block.length, offset);
        if (!bytesRead) throw new Error('Incomplete PCM spool');
        offset += bytesRead;
        yield block.subarray(0, bytesRead);
    }
}

// FFmpeg decodes once, as fast as the source permits. Use a private temporary
// file rather than retaining a whole decoded song in the shard heap.
async function* prepare(input, options) {
    const { decide, complete, timeoutMs = 12000, maxBytes = MAX_SECONDS * BYTES_PER_SECOND } = options;
    const file = path.join(os.tmpdir(), 'ignite-pcm-' + randomUUID());
    const meter = new TrackLoudness();
    let handle;
    let size = 0;
    let deadline;
    let pending;
    let timedOut = false;
    const iterator = input[Symbol.asyncIterator]();
    try {
        try {
            handle = await fs.open(file, 'wx+', 0o600);
        } catch (error) {
            log.warn({ code: error.code }, 'PCM spool unavailable');
        }
        let measured = false;
        while (handle && (!input.destroyed || input.readableEnded)) {
            pending = iterator.next();
            // A skip can abort this read while the buffered prefix drains.
            pending.catch(() => {});
            let timer;
            const remaining = deadline == null ? null : deadline - Date.now();
            if (remaining != null && remaining <= 0) { timedOut = true; break; }
            const part = remaining == null ? await pending : await Promise.race([
                pending,
                new Promise(resolve => { timer = setTimeout(() => resolve(null), remaining); }),
            ]).finally(() => clearTimeout(timer));
            if (!part) { timedOut = true; break; }
            if (part.done) {
                measured = complete(size / BYTES_PER_SECOND);
                pending = null;
                break;
            }
            deadline ??= Date.now() + timeoutMs;
            const chunk = part.value;
            if (size + chunk.length > maxBytes || reserved + chunk.length > MAX_STORAGE) break;
            reserved += chunk.length;
            try {
                await handle.writeFile(chunk);
            } catch (error) {
                reserved -= chunk.length;
                log.warn({ code: error.code }, 'Could not buffer complete track');
                break;
            }
            size += chunk.length;
            meter.add(chunk);
            pending = null;
        }
        if (input.destroyed && !input.readableEnded) return;
        decide(measured ? meter.gain() : null);
        if (size) yield* replay(handle, size);
    } finally {
        reserved -= size;
        if (handle) {
            await handle.close().catch(() => {});
            await fs.unlink(file).catch(error => log.warn({ code: error.code }, 'PCM cleanup failed'));
        }
    }
    // Slow or oversized input: play the entire track at unity, including the
    // already buffered prefix. Never derive a gain from that prefix.
    // If a finite source arrived too slowly, finish metering during playback.
    // Only a later playback may use that result. Do not cache a skip or a partial file.
    if (!pending && handle) return;
    let learn = timedOut && !!options.remember;
    for (;;) {
        const part = await (pending || iterator.next());
        pending = null;
        if (part.done) break;
        size += part.value.length;
        if (size > maxBytes) learn = false;
        if (learn) meter.add(part.value);
        yield part.value;
    }
    if (learn && complete(size / BYTES_PER_SECOND)) options.remember(meter.gain());
}

function bufferTrack(target, options) {
    // DisTube kills stream.stream on skip, even after FFmpeg has already exited.
    const input = new PassThrough({ autoDestroy: false });
    const output = Readable.from(prepare(input, options), { objectMode: false });
    output.once('error', error => target.destroy(error));
    input.once('error', error => target.destroy(error));
    target.once('close', () => { input.destroy(); output.destroy(); });
    input.once('close', () => {
        if (!target.readableEnded) { output.destroy(); target.destroy(); }
    });
    output.pipe(target);
    return input;
}

module.exports = { bufferTrack, MAX_SECONDS };
