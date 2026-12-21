'use strict';

// Compare two receiver WAV captures and their sender/receiver JSON sidecars.
const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const ffmpeg = process.env.FFMPEG_PATH || require('ffmpeg-static') || 'ffmpeg';

// The paired receiver writes a canonical 44-byte WAV header and stereo s16le.
// Measure the middle second of each two-second section, clear of transitions.
async function sections(file) {
    const wav = await fs.readFile(file);
    if (wav.toString('ascii', 36, 40) !== 'data' || wav.readUInt32LE(28) !== 192000 ||
        wav.length < 44 + 5.5 * 192000) throw new Error('Unexpected or truncated contrast capture');
    return [0.5, 2.5, 4.5].map(second => {
        const start = 44 + 192000 * second;
        let sum = 0;
        for (let i = start; i < start + 192000; i += 2) sum += wav.readInt16LE(i) ** 2;
        if (!sum) throw new Error('Missing audio in contrast capture');
        return Number((10 * Math.log10(sum / 96000 / 32768 ** 2)).toFixed(3));
    });
}

async function measure(file) {
    const args = ['-hide_banner', '-nostats', '-v', 'info', '-i', file,
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'];
    const child = spawn(ffmpeg, args, { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    if (code !== 0) throw new Error(`FFmpeg exited ${code}: ${stderr.slice(-250)}`);
    const match = stderr.match(/\{\s*"input_i"[\s\S]*?\}/);
    if (!match) throw new Error(`No loudness stats for ${file}`);
    const stats = JSON.parse(match[0]);
    return { lufsI: stats.input_i, truePeakDbtp: stats.input_tp, lraLu: stats.input_lra };
}

async function one(label, wav, senderFile) {
    const [receiver, sender, loudness] = await Promise.all([
        fs.readFile(`${wav}.json`, 'utf8').then(JSON.parse),
        fs.readFile(senderFile, 'utf8').then(JSON.parse),
        measure(wav),
    ]);
    const caseName = process.env.BENCH_CASE || 'normal';
    const run = sender.results?.find((entry) => entry.name === (caseName === 'youtube' ? 'public_youtube_19s' : caseName));
    if (!run || !Number.isFinite(run.startedEpochMs)) throw new Error(`${senderFile} lacks a ${caseName} sender start marker`);
    if (!Number.isFinite(receiver.firstPacketEpochMs)) throw new Error(`${wav} received no Opus packets`);
    return { label, ...loudness, levelingApplied: run.levelingApplied,
        sectionsRmsDbfs: caseName === 'track_contrast' ? await sections(wav) : undefined,
        ttfaReceivedMs: receiver.firstPacketEpochMs - run.startedEpochMs,
        receivedPackets: receiver.packetCount, maxPacketGapMs: receiver.maxPacketGapMs,
        gapsOver500Ms: receiver.gapsOver500Ms, decodeErrors: receiver.decodeErrors,
        removedSeconds: run.removedSeconds ?? 0, senderFrames: run.opusPackets, senderErrors: run.errors };
}

async function main() {
    const [controlWav, controlSender, candidateWav, candidateSender] = process.argv.slice(2);
    if (![controlWav, controlSender, candidateWav, candidateSender].every(Boolean)) {
        throw new Error('Usage: node scripts/volume-compare-captures.js control.wav control-sender.json candidate.wav candidate-sender.json');
    }
    const control = await one('control', controlWav, controlSender);
    const candidate = await one('candidate', candidateWav, candidateSender);
    const difference = {
        lufsLu: Number(candidate.lufsI) - Number(control.lufsI),
        truePeakDb: Number(candidate.truePeakDbtp) - Number(control.truePeakDbtp),
        ttfaMs: candidate.ttfaReceivedMs - control.ttfaReceivedMs,
        gapsOver500Ms: candidate.gapsOver500Ms - control.gapsOver500Ms,
    };
    if (control.sectionsRmsDbfs) {
        const gains = candidate.sectionsRmsDbfs.map((db, i) => Number((db - control.sectionsRmsDbfs[i]).toFixed(3)));
        difference.sectionGainDb = gains;
        difference.gainSpreadDb = Number((Math.max(...gains) - Math.min(...gains)).toFixed(3));
    }
    process.stdout.write(`${JSON.stringify({ control, candidate, difference }, null, 2)}\n`);
}

main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
