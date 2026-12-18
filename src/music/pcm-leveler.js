'use strict';

const { Transform } = require('node:stream');

// DisTube v5: 48 kHz, two channels, signed 16-bit little endian.
// One 10 ms block of lookahead for the linked stereo peak envelope.
const FRAMES = 480;
const BYTES = FRAMES * 4;
const TARGET = 10 ** ((-16 + 0.691) / 10) * 32768 ** 2;
const GATE = TARGET * 10 ** (-40 / 10);
const PEAK = 0.69 * 32768; // Leave headroom for intersample and Opus overshoot.

// ITU-R BS.1770 K-weighting at 48 kHz. Meter only, never EQ the audio.
class Meter {
    a = 0;
    b = 0;
    c = 0;
    d = 0;

    sample(x) {
        const y = 1.53512485958697 * x + this.a;
        this.a = -2.69169618940638 * x + 1.69065929318241 * y + this.b;
        this.b = 1.19839281085285 * x - 0.73248077421585 * y;
        const z = y + this.c;
        this.c = -2 * y + 1.99004745483398 * z + this.d;
        this.d = y - 0.99007225036621 * z;
        return z * z;
    }
}

class PcmLeveler extends Transform {
    left = new Meter();
    right = new Meter();
    tail = Buffer.alloc(0);
    power = 0;
    activeBlocks = 0;
    fast = 0;
    quietBlocks = 0;
    gain = 1;
    ceiling = 1;
    level = 1;

    measure(samples) {
        let power = 0;
        let peak = 1;
        for (let i = 0; i < samples.length; i += 2) {
            const l = samples[i];
            const r = samples[i + 1];
            power += this.left.sample(l) + this.right.sample(r);
            peak = Math.max(peak, Math.abs(l), Math.abs(r));
        }
        power /= samples.length / 2;
        this.fast += (power - this.fast) / 10;
        // Running mean at startup, then a slow rolling estimate. Ignore pauses
        // and quiet tails so they cannot wind up the gain during silence.
        if (power > GATE && power < this.power * 0.025) this.quietBlocks++;
        else if (power > GATE) this.quietBlocks = 0;
        if (this.quietBlocks > 200) {
            this.power = this.fast;
            this.activeBlocks = 10;
            this.quietBlocks = 0;
        }
        if (power > Math.max(GATE, this.power * 0.025)) {
            this.activeBlocks = Math.min(this.activeBlocks + 1, 800);
            this.power += (power - this.power) / this.activeBlocks;
            // A sustained jump (e.g. after a quiet intro) must not inherit
            // the boost accumulated by the preceding passage.
            if (this.fast > this.power * (this.activeBlocks < 120 ? 3 : 5)) {
                this.power = this.fast;
                this.activeBlocks = 10;
            }
            const desired = Math.min(8, Math.sqrt(TARGET / this.power));
            const speed = desired < this.gain ? (this.activeBlocks < 100 ? 0.22 : 0.06) : 0.02;
            this.gain += Math.min(this.gain * 0.055, (desired - this.gain) * speed);
        }
        return Math.min(8, PEAK / peak, Math.sqrt(2.8 * TARGET / Math.max(this.fast, 1)));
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
