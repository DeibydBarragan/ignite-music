'use strict';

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

// BS.1770 integrated loudness: overlapping 400 ms windows, 100 ms hop.
// All energies here are in signed 16-bit sample units, summed across channels.
const energy = lufs => 32768 ** 2 * 10 ** ((lufs + 0.691) / 10);
const FLOOR = energy(-70);
const TARGET = energy(-16);
const HOP = 4800;

class TrackLoudness {
    left = new Meter();
    right = new Meter();
    tail = Buffer.alloc(0);
    windows = [];
    hops = [];
    sum = 0;
    frames = 0;

    add(chunk) {
        const data = this.tail.length ? Buffer.concat([this.tail, chunk]) : chunk;
        const end = data.length - data.length % 4;
        for (let i = 0; i < end; i += 4) {
            this.sum += this.left.sample(data.readInt16LE(i)) + this.right.sample(data.readInt16LE(i + 2));
            if (++this.frames < HOP) continue;
            this.hops.push(this.sum / HOP);
            if (this.hops.length === 4) {
                const average = this.hops.reduce((a, b) => a + b, 0) / 4;
                if (average > FLOOR) this.windows.push(average);
                this.hops.shift();
            }
            this.frames = this.sum = 0;
        }
        this.tail = data.subarray(end);
    }

    gain() {
        if (!this.windows.length) return 1;
        const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
        const relative = mean(this.windows) / 10;
        const gated = mean(this.windows.filter(power => power > relative));
        return Math.min(8, Math.sqrt(TARGET / gated));
    }
}

module.exports = { TrackLoudness };
