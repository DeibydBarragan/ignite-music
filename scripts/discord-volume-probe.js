'use strict';

// Authorized live Discord probe. Uses the current bot token without printing it,
// plays synthetic WAVs in an empty "Tests" voice channel, and leaves no queue state.
const { spawn } = require('node:child_process');
const { createServer } = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { once } = require('node:events');
const { Client, Events, GatewayIntentBits, ChannelType, PermissionFlagsBits } = require('discord.js');
const { joinVoiceChannel, entersState, VoiceConnectionStatus, createAudioPlayer, AudioPlayerStatus, NoSubscriberBehavior } = require('@discordjs/voice');
const { DisTubeStream } = require('distube');
const config = require('../src/config');
const { StreamRelay } = require('../src/music/relay');
const { YouTubePlugin } = require('../src/music/plugins');

const ffmpeg = config.ffmpegPath || require('ffmpeg-static') || 'ffmpeg';
const { levelStream, isLeveled } = require('../src/music/playback-leveling');
const { trimIntro } = require('../src/music/intro-trimmer');
const useCandidate = process.env.BENCH_CANDIDATE === '1';
const useRelay = process.env.BENCH_RELAY === '1';
const useYouTube = process.env.BENCH_YOUTUBE === '1';
const selectedCase = process.env.BENCH_CASE || null;
const musicFile = process.env.BENCH_MUSIC_FILE || null;
const outgoing = process.env.BENCH_OUTGOING === '1';

async function measureOutgoing(packets) {
    const { Decoder } = require('prism-media').opus;
    const decoder = new Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    const chunks = [];
    decoder.on('data', chunk => chunks.push(chunk));
    const finished = once(decoder, 'end');
    for (const packet of packets) decoder.write(packet);
    decoder.end();
    await finished;
    const child = spawn(ffmpeg, ['-hide_banner', '-nostats', '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', '-',
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.end(Buffer.concat(chunks));
    const [code] = await once(child, 'close');
    if (code !== 0) throw new Error('Outgoing audio analysis failed');
    const stats = JSON.parse(stderr.match(/\{\s*"input_i"[\s\S]*?\}/)[0]);
    return { lufs: stats.input_i, peak: stats.input_tp, range: stats.input_lra };
}

const cases = [
    { name: 'quiet', peak: -30 },
    { name: 'normal', peak: -16 },
    { name: 'loud', peak: -6 },
    { name: 'leading_silence', peak: -16, silence: 2 },
];

function ff(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpeg, ['-hide_banner', '-v', 'error', ...args], { windowsHide: true });
        let stderr = '';
        child.stderr.on('data', (data) => { stderr += data; });
        child.once('error', reject);
        child.once('close', (code) => code === 0 ? resolve() : reject(new Error(stderr || `ffmpeg exited ${code}`)));
    });
}

async function makeWav(dir, item) {
    const file = path.join(dir, `${item.name}.wav`);
    if (item.name === 'track_contrast') {
        // Three two-second sections. 10x amplitude in the middle = +20 dB.
        const source = "aevalsrc=0.05*(1+9*between(t\\,2\\,4))*sin(2*PI*997*t):s=48000:d=6";
        await ff(['-f', 'lavfi', '-i', source, '-c:a', 'pcm_s16le', file]);
        return file;
    }
    const filter = [`volume=${10 ** (item.peak / 20) / 0.125}`];
    if (item.silence) filter.push(`adelay=${item.silence * 1000}|${item.silence * 1000}`);
    await ff(['-f', 'lavfi', '-i', 'sine=frequency=997:sample_rate=48000:duration=4', '-af', filter.join(','), '-c:a', 'pcm_s16le', file]);
    return file;
}

async function playOne(player, url, name) {
    const stream = new DisTubeStream(url, {
        ffmpeg: {
            path: ffmpeg,
            args: { global: { benchmark: true }, input: { reconnect: 1, reconnect_streamed: 1, reconnect_delay_max: 5, seekable: useRelay || useYouTube ? 0 : null }, output: {} },
        },
    });
    if (useCandidate && !levelStream(stream)) throw new Error('Could not install leveler');
    if (name === 'leading_silence' && process.env.BENCH_TRIM_INTRO === '1') {
        if (!trimIntro(stream, { duration: 6 }, { enabled: true, minSeconds: 2, maxSeconds: 10, protect: true })) {
            throw new Error('Could not install intro trimmer');
        }
    }
    const t0 = performance.now();
    const startedEpochMs = Date.now();
    const cpuStart = process.cpuUsage();
    let firstPcmMs = null;
    let firstFrameMs = null;
    let playingMs = null;
    let idleMs = null;
    let ffmpegCpuMs = null;
    let opusPackets = 0;
    let maxFrameGapMs = 0;
    let lastFrameAt = null;
    const errors = [];
    const packets = [];
    stream.stream.once('data', () => { firstPcmMs = performance.now() - t0; });
    const read = stream.audioResource.read.bind(stream.audioResource);
    stream.audioResource.read = () => {
        const packet = read();
        if (packet) {
            const now = performance.now();
            if (firstFrameMs === null) firstFrameMs = now - t0;
            if (lastFrameAt !== null) maxFrameGapMs = Math.max(maxFrameGapMs, now - lastFrameAt);
            lastFrameAt = now;
            opusPackets++;
            if (outgoing) packets.push(Buffer.from(packet));
        }
        return packet;
    };
    stream.on('debug', (line) => {
        const match = line.match(/bench: utime=([\d.]+)s stime=([\d.]+)s/);
        if (match) ffmpegCpuMs = (Number(match[1]) + Number(match[2])) * 1000;
    });
    stream.on('error', (error) => { errors.push(error.code || error.name); });
    const onState = (_oldState, state) => {
        if (state.status === AudioPlayerStatus.Playing && playingMs === null) playingMs = performance.now() - t0;
        if (state.status === AudioPlayerStatus.Idle && playingMs !== null) idleMs = performance.now() - t0;
    };
    player.on('stateChange', onState);
    try {
        stream.spawn();
        player.play(stream.audioResource);
        await entersState(player, AudioPlayerStatus.Playing, 15_000);
        await entersState(player, AudioPlayerStatus.Idle, 60_000);
        await new Promise((resolve) => setTimeout(resolve, 100));
        const cpu = process.cpuUsage(cpuStart);
        const nodeCpuMs = (cpu.user + cpu.system) / 1000;
        const sent = outgoing ? await measureOutgoing(packets) : undefined;
        return { name, sent, levelingApplied: isLeveled(stream), removedSeconds: stream.seekTime, startedEpochMs, firstPcmMs, firstFrameMs, playingMs, playbackDurationMs: idleMs - playingMs, opusPackets, maxFrameGapMs, ffmpegCpuMs, nodeCpuMs, nodeRssMb: process.memoryUsage().rss / 1024 / 1024, errors };
    } finally {
        player.off('stateChange', onState);
        stream.kill();
    }
}

async function main() {
    if (selectedCase === 'track_contrast') cases.push({ name: selectedCase });
    if (!config.discord.token || !config.discord.guildId) throw new Error('DISCORD_TOKEN and GUILD_ID are required');
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ignite-discord-volume-'));
    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
    let server;
    let connection;
    let relay;
    try {
        const files = new Map();
        if (musicFile) {
            const allowedDir = path.resolve(config.root, 'data', 'volume-sources');
            const resolved = path.resolve(musicFile);
            if (path.dirname(resolved) !== allowedDir || path.extname(resolved) !== '.ogg') throw new Error('Invalid music sample path');
            files.set('/music.ogg', { file: resolved, size: (await fsp.stat(resolved)).size });
        } else if (!useYouTube) for (const item of cases.filter((entry) => !selectedCase || entry.name === selectedCase)) {
            const file = await makeWav(dir, item);
            files.set(`/${item.name}.wav`, { file, size: (await fsp.stat(file)).size });
        }
        server = createServer((req, res) => {
            const entry = files.get(new URL(req.url, 'http://localhost').pathname);
            if (!entry) { res.writeHead(404).end(); return; }
            res.writeHead(200, { 'content-type': musicFile ? 'audio/ogg' : 'audio/wav', 'content-length': entry.size });
            if (req.method === 'HEAD') { res.end(); return; }
            fs.createReadStream(entry.file).pipe(res);
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const ready = once(client, Events.ClientReady);
        const token = outgoing ? process.env.VOLUME_CAPTURE_BOT_TOKEN : config.discord.token;
        if (!token || (outgoing && token === config.discord.token)) throw new Error('Invalid test bot');
        await client.login(token);
        await ready;
        const guild = await client.guilds.fetch(config.discord.guildId);
        if (guild.voiceStates.cache.get(client.user.id)?.channelId) throw new Error('Sender already in voice');
        const channels = await guild.channels.fetch();
        const channel = [...channels.values()].find((item) => item?.type === ChannelType.GuildVoice
            && item.name === 'Tests' && (item.members.size === 0 || (process.env.BENCH_RECEIVER_PRESENT === '1' && item.members.size === 1 && [...item.members.values()].every((member) => member.user.bot && member.id === process.env.BENCH_RECEIVER_ID)))
            && item.permissionsFor(client.user)?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak]));
        if (!channel) throw new Error('Empty accessible Tests voice channel not found');
        client.on(Events.VoiceStateUpdate, (_, state) => {
            if (state.channelId === channel.id && state.id !== client.user.id && state.id !== process.env.BENCH_RECEIVER_ID) {
                if (connection?.state.status !== VoiceConnectionStatus.Destroyed) connection?.destroy();
                connection = null;
            }
        });
        connection = joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true });
        await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
        const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
        player.on('error', (error) => { process.stderr.write(`audioPlayer=${error.code || error.name}\n`); });
        connection.subscribe(player);
        const results = [];
        if (useRelay || useYouTube) relay = new StreamRelay({ dir: path.join(dir, 'relay') });
        if (useYouTube) {
            const plugin = new YouTubePlugin({ relay });
            const song = await plugin.resolve('https://www.youtube.com/watch?v=jNQXAC9IVRw', { metadata: { guildId: guild.id } });
            const url = await plugin.getStreamURL(song);
            results.push(await playOne(player, url, 'public_youtube_19s'));
        } else for (const item of musicFile ? [{ name: selectedCase }] : cases.filter((entry) => !selectedCase || entry.name === selectedCase)) {
                if (!connection) throw Error('Tests no longer empty');
                const source = `http://127.0.0.1:${server.address().port}/${musicFile ? 'music.ogg' : `${item.name}.wav`}`;
                const url = useRelay ? await relay.register({ url: source }) : source;
                if (useRelay) await relay.warm(url);
                results.push(await playOne(player, url, item.name));
        }
        if (!connection) throw Error('Tests no longer empty');
        process.stdout.write(`${JSON.stringify({ observedAt: new Date().toISOString(), voiceReady: true, channel: 'Tests', candidate: useCandidate, relay: useRelay, youtube: useYouTube, results }, null, 2)}\n`);
    } finally {
        connection?.destroy();
        client.destroy();
        relay?.close();
        if (server) await new Promise((resolve) => server.close(resolve));
        await fsp.rm(dir, { recursive: true, force: true });
    }
}

main().catch((error) => { process.stderr.write(`probe failed: ${error.code || error.name}\n`); process.exitCode = 1; });
