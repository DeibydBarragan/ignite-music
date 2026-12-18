'use strict';

// Local, credential-free phase 1 benchmark. This measures synthetic signals and
// FFmpeg's decode-to-PCM path; it does not emulate Discord voice delivery.
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const ffmpeg = process.env.FFMPEG_PATH || require('ffmpeg-static') || 'ffmpeg';
const duration = Number(process.env.BENCH_DURATION || 8);
const sampleRate = 48000;
const cases = [
    { name: 'quiet', level: -30 },
    { name: 'normal', level: -16 },
    { name: 'loud', level: -6 },
    { name: 'leading_silence', level: -16, silence: 2 },
    { name: 'digital_silence', silenceOnly: true },
    { name: 'pink_noise_broadband', signal: 'pink', amplitude: 0.12, seed: 216043 },
    { name: 'pink_noise_dynamic', signal: 'pink', dynamic: true, seed: 216044 },
];

function run(args, { capture = false, info = false } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpeg, ['-hide_banner', '-nostats', '-v', info ? 'info' : 'error', ...args], { windowsHide: true });
        let stdout = '';
        let stderr = '';
        const started = performance.now();
        let firstByteMs = null;
        child.stdout.on('data', (chunk) => {
            if (firstByteMs === null) firstByteMs = performance.now() - started;
            if (capture) stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        child.once('error', reject);
        child.once('close', (code) => {
            const elapsedMs = performance.now() - started;
            const bench = stderr.match(/bench: utime=([\d.]+)s stime=([\d.]+)s/);
            if (code !== 0) return reject(new Error(stderr || `ffmpeg exited ${code}`));
            resolve({ stdout, stderr, elapsedMs, firstByteMs, cpuMs: bench ? (Number(bench[1]) + Number(bench[2])) * 1000 : null });
        });
    });
}

async function main() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ignite-volume-'));
    const results = [];
    try {
        for (const item of cases) {
            const wav = path.join(dir, `${item.name}.wav`);
            const input = item.silenceOnly
                ? ['-f', 'lavfi', '-i', `anullsrc=r=${sampleRate}:cl=stereo:d=${duration}`]
                : item.signal === 'pink'
                    ? ['-f', 'lavfi', '-i', `anoisesrc=color=pink:sample_rate=${sampleRate}:duration=${duration}:amplitude=${item.amplitude || 1}:seed=${item.seed}`]
                    : ['-f', 'lavfi', '-i', `sine=frequency=997:sample_rate=${sampleRate}:duration=${duration}`];
            const gain = item.signal === 'pink' || item.silenceOnly ? 'anull' : `volume=${10 ** (item.level / 20) / 0.125}`;
            const dynamic = item.dynamic ? `volume='if(lt(t,${duration / 2}),0.03,0.25)':eval=frame` : null;
            const filters = [item.silenceOnly ? 'anull' : dynamic || gain, item.silence ? `adelay=${item.silence * 1000}|${item.silence * 1000}` : null].filter(Boolean).join(',');
            await run([...input, '-af', filters, '-c:a', 'pcm_s16le', wav]);
            const analysis = await run(['-i', wav, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { capture: true, info: true });
            const match = analysis.stderr.match(/\{\s*"input_i"[\s\S]*?\}/);
            const loudnorm = match ? JSON.parse(match[0]) : null;
            const pcm = await run(['-i', wav, '-benchmark', '-f', 's16le', '-ac', '2', '-ar', String(sampleRate), 'pipe:1'], { info: true });
            results.push({
                case: item.name,
                inputI_LUFS: loudnorm?.input_i ?? null,
                inputTP_dBTP: loudnorm?.input_tp ?? null,
                inputLRA_LU: loudnorm?.input_lra ?? null,
                decodeToPcmFirstByteMs: Number(pcm.firstByteMs?.toFixed(2) ?? 0),
                decodeToPcmWallMs: Number(pcm.elapsedMs.toFixed(2)),
                decodeToPcmCpuMs: pcm.cpuMs === null ? null : Number(pcm.cpuMs.toFixed(2)),
                ffmpegVersion: (await run(['-version'], { capture: true })).stdout.split('\n')[0],
            });
        }
        process.stdout.write(`${JSON.stringify({ generatedAt: new Date().toISOString(), host: `${os.platform()} ${os.release()} ${os.arch()}`, cpuCount: os.cpus().length, durationSeconds: duration, sampleRate, ffmpeg, results }, null, 2)}\n`);
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}

main().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1; });
