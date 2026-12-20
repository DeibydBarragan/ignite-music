'use strict';

const { Transform } = require('node:stream');

// FFmpeg PCM s16le, 48 kHz stereo. Decide in 10 ms blocks, never by packet size.
const BLOCK = 1920;

class IntroTrimmer extends Transform {
    constructor({ minSeconds, maxSeconds, protect }, onSkip) {
        super();
        this.minimum = Math.round(minSeconds * 100);
        this.maximum = Math.max(this.minimum, Math.round(maxSeconds * 100));
        this.threshold = protect ? 6 : 65;
        this.onSkip = onSkip;
        this.blocks = 0;
        this.pending = [];
        this.tail = Buffer.alloc(0);
        this.done = false;
    }

    finishIntro() {
        if (this.done) return;
        this.done = true;
        const removed = this.blocks - this.pending.length;
        if (removed) this.onSkip(removed / 100);
        if (this.pending.length) this.push(Buffer.concat(this.pending));
        this.pending = [];
    }

    _transform(chunk, _encoding, callback) {
        if (this.done) return callback(null, chunk);
        const data = this.tail.length ? Buffer.concat([this.tail, chunk]) : chunk;
        let offset = 0;
        while (offset + BLOCK <= data.length) {
            let quiet = true;
            for (let i = offset; i < offset + BLOCK; i += 2) {
                if (Math.abs(data.readInt16LE(i)) > this.threshold) { quiet = false; break; }
            }
            if (!quiet) {
                this.finishIntro();
                break;
            }
            this.pending.push(data.subarray(offset, offset + BLOCK));
            offset += BLOCK;
            this.blocks++;
            // Retain 80 ms of preroll to avoid clipping a soft attack.
            if (this.blocks >= this.minimum) this.pending = this.pending.slice(-8);
            if (this.blocks - this.pending.length >= this.maximum) {
                this.finishIntro();
                break;
            }
        }
        this.tail = this.done ? Buffer.alloc(0) : Buffer.from(data.subarray(offset));
        callback(null, this.done ? data.subarray(offset) : undefined);
    }

    _flush(callback) {
        this.finishIntro();
        callback(null, this.tail);
    }
}

function trimIntro(stream, song, options) {
    if (!options?.enabled || options.minSeconds > options.maxSeconds || !song || song.isLive || song.stream?.song?.isLive ||
        !(song.duration > options.minSeconds) || stream?.seekTime !== 0) return false;
    const destination = stream.stream;
    if (!destination?.writable || typeof destination.vol !== 'number') return false;
    const trim = new IntroTrimmer(options, seconds => { stream.seekTime += seconds; });
    Object.defineProperty(trim, 'vol', {
        get: () => destination.vol,
        set: value => { destination.vol = value; },
    });
    trim.once('error', error => destination.destroy(error));
    trim.once('close', () => { if (!trim.readableEnded) destination.destroy(); });
    destination.once('close', () => trim.destroy());
    trim.pipe(destination);
    stream.stream = trim;
    return true;
}

module.exports = { IntroTrimmer, trimIntro };
