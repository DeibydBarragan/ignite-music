'use strict';

// Offline 48 kHz stereo, with optional Discord-style Opus round trip.
const { spawnSync } = require('node:child_process');
const { Readable, PassThrough } = require('node:stream');
const { performance } = require('node:perf_hooks');
const prism = require('prism-media');
const { levelStream } = require('../src/music/playback-leveling');
const ffmpeg = process.env.FFMPEG_PATH || require('ffmpeg-static');
const pcm = ['-f', 's16le', '-ar', '48000', '-ac', '2'];
const cases = {
    violin: ['-i', 'data/volume-sources/jazz-violin.ogg'],
    piano: ['-i', 'data/volume-sources/brahms-waltz.ogg'],
    pink: ['-f', 'lavfi', '-i', 'anoisesrc=color=pink:r=48000:d=8:amplitude=0.12:seed=216043'],
    dynamic: ['-f', 'lavfi', '-i', "anoisesrc=color=pink:r=48000:d=8:seed=216044,volume='if(lt(t,4),0.03,0.25)':eval=frame"],
    silence: ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=4'],
};
for (const [name, db] of Object.entries({ quiet: -30, normal: -16, loud: -6, intro: -16 })) {
    const delay = name === 'intro' ? ',adelay=2000' : '';
    cases[name] = ['-f', 'lavfi', '-i', `sine=f=997:r=48000:d=5,volume=${10 ** (db / 20) / 0.125}${delay}`];
}

function ff(args, input) {
    const result = spawnSync(ffmpeg, ['-hide_banner', '-nostats', ...args], {
        input, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
    });
    if (result.status !== 0) throw result.error || new Error(result.stderr.toString().slice(-240));
    return result;
}

function measure(input) {
    const result = ff([...pcm, '-i', '-', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], input);
    const data = JSON.parse(result.stderr.toString().match(/\{\s*"input_i"[\s\S]*?\}/)[0]);
    return { lufs: data.input_i, peak: data.input_tp, range: data.input_lra };
}

async function processPcm(input, opus) {
    const chunks = [];
    for (let offset = 0; offset < input.length; offset += 16384) chunks.push(input.subarray(offset, offset + 16384));
    const volume = Object.assign(new PassThrough(), { vol: 1 });
    const stream = { stream: volume };
    levelStream(stream);
    Readable.from(chunks).pipe(stream.stream);
    let source = volume;
    if (opus) {
        const settings = { rate: 48000, channels: 2, frameSize: 960 };
        source = source.pipe(new prism.opus.Encoder(settings)).pipe(new prism.opus.Decoder(settings));
    }
    const output = [];
    for await (const part of source) output.push(part);
    return Buffer.concat(output);
}

async function main() {
    const results = {};
    for (const [name, args] of Object.entries(cases)) {
        if (process.argv.length > 2 && !process.argv.includes(name)) continue;
        const input = ff([...args, ...pcm, '-'], undefined).stdout;
        const t = performance.now();
        const output = await processPcm(input, false);
        const ms = Math.round(performance.now() - t);
        if (output.length !== input.length) throw new Error('Length mismatch');
        const decoded = await processPcm(input, true);
        results[name] = { ms, input: measure(input), output: measure(output), opus: measure(decoded) };
    }
    process.stdout.write(JSON.stringify(results, null, 2) + '\n');
}
main().catch(error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
