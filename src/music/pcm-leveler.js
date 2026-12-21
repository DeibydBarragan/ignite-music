'use strict';

const { Transform } = require('node:stream');

// DisTube v5: 48 kHz, two channels, signed 16-bit little endian.
// One 10 ms block of lookahead for the linked stereo peak envelope.
const FRAMES = 480;
const BYTES = FRAMES * 4;
const PEAK = 0.69 * 32768; // Leave headroom for intersample and Opus overshoot.

// A fixed track multiplier. Only the sample peak limiter has an envelope.
class PcmLeveler extends Transform {
    tail = Buffer.alloc(0);
    ceiling = 1;
    level = 1;
    gain = 1;

    constructor(gain = 1) {
        super();
        this.setGain(gain);
    }

    setGain(value) {
        // The analyzer must finish before the first frame is passed to this stage.
        if (this.started) throw new Error('Track gain already locked');
        this.gain = this.level = this.ceiling = value;
    }

    measure(samples) {
        let peak = 1;
        for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
        return Math.min(this.gain, PEAK / peak);
    }

    render(samples, next) {
        const end = Math.min(this.gain, this.ceiling, next, this.level * 1.12);
        const start = Math.min(this.level, this.ceiling);
        const step = (end - start) / (samples.length / 2);
        for (let i = 0; i < samples.length; i += 2) {
            const scale = start + step * (i / 2);
            samples[i] *= scale;
            samples[i + 1] *= scale;
        }
        this.level = end;
    }

    // Keep one measured block and any incomplete stereo data. Forward a
    // single contiguous buffer per decoder write instead of 100 writes/s.
    processBlocks(chunk, final) {
        this.started = true;
        const data = Buffer.concat([this.tail, chunk]);
        const usable = data.length - data.length % (final ? 4 : BYTES);
        const samples = new Int16Array(data.buffer, data.byteOffset, usable / 2);
        const block = BYTES / 2;
        let offset = this.tail.length >= BYTES ? block : 0;
        for (; offset < samples.length; offset += block) {
            const next = this.measure(samples.subarray(offset, offset + block));
            if (offset) this.render(samples.subarray(offset - block, offset), next);
            this.ceiling = next;
        }
        if (final && usable) this.render(samples.subarray(offset - block), 8);
        const ready = final ? usable : Math.max(0, usable - BYTES);
        this.tail = data.subarray(ready);
        if (ready) this.push(data.subarray(0, ready));
    }

    _transform(chunk, encoding, done) {
        this.processBlocks(chunk, false);
        done();
    }

    _flush(done) {
        this.processBlocks(Buffer.alloc(0), true);
        done();
    }
}

module.exports = { PcmLeveler };
