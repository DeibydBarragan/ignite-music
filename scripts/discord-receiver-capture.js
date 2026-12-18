'use strict';

// Captures one sender from a second test bot in the same Discord voice channel.
const fs = require('node:fs/promises');
const path = require('node:path');
const { Client, Events, GatewayIntentBits, ChannelType, PermissionFlagsBits } = require('discord.js');
const { joinVoiceChannel, entersState, VoiceConnectionStatus, EndBehaviorType } = require('@discordjs/voice');
const prism = require('prism-media');
const config = require('../src/config');

function wavHeader(size) {
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(size + 36, 4);
    header.write('WAVEfmt ', 8);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(2, 22);
    header.writeUInt32LE(48000, 24);
    header.writeUInt32LE(192000, 28);
    header.writeUInt16LE(4, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(size, 40);
    return header;
}

async function main() {
    const output = process.argv[2];
    const token = process.env.VOLUME_CAPTURE_BOT_TOKEN;
    const senderId = config.discord.clientId;
    if (!output || !token || !senderId || !config.discord.guildId) {
        throw new Error('Provide output WAV path, VOLUME_CAPTURE_BOT_TOKEN, CLIENT_ID and GUILD_ID');
    }
    const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
    let connection;
    try {
        const ready = new Promise((resolve) => client.once(Events.ClientReady, resolve));
        await client.login(token);
        await ready;
        if (client.user.id === senderId) throw new Error('Capture bot must be different from the music bot');
        const guild = await client.guilds.fetch(config.discord.guildId);
        if (guild.voiceStates.cache.get(senderId)?.channelId || guild.voiceStates.cache.get(client.user.id)?.channelId) {
            throw new Error('Benchmark bot already in voice');
        }
        const channels = await guild.channels.fetch();
        const channel = [...channels.values()].find((item) => item?.type === ChannelType.GuildVoice
            && item.name === 'Tests' && item.members.size === 0
            && item.permissionsFor(client.user)?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.ViewChannel]));
        if (!channel) throw new Error('Empty accessible Tests channel not found');
        connection = joinVoiceChannel({ channelId: channel.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: false });
        await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
        const opus = connection.receiver.subscribe(senderId, { end: { behavior: EndBehaviorType.Manual } });
        const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
        const chunks = [];
        const packetTimes = [];
        let decodeErrors = 0;
        opus.on('data', () => packetTimes.push(Date.now()));
        opus.on('error', () => { decodeErrors++; });
        decoder.on('data', (chunk) => chunks.push(chunk));
        decoder.on('error', () => { decodeErrors++; });
        opus.pipe(decoder);
        process.stdout.write('READY\n');
        const captureSeconds = Number(process.env.BENCH_CAPTURE_SECONDS || 9);
        if (!Number.isFinite(captureSeconds) || captureSeconds < 1 || captureSeconds > 45) throw new Error('Invalid capture duration');
        await new Promise((resolve, reject) => {
            const noAudio = setTimeout(() => reject(new Error('No sender packets within 45 seconds')), 45_000);
            opus.once('data', () => {
                clearTimeout(noAudio);
                setTimeout(resolve, captureSeconds * 1000);
            });
        });
        opus.destroy();
        const pcm = Buffer.concat(chunks);
        await fs.mkdir(path.dirname(path.resolve(output)), { recursive: true });
        await fs.writeFile(output, Buffer.concat([wavHeader(pcm.length), pcm]));
        const gaps = packetTimes.slice(1).map((time, index) => time - packetTimes[index]);
        const metadata = { capturedAt: new Date().toISOString(), firstPacketEpochMs: packetTimes[0] ?? null, packetCount: packetTimes.length, maxPacketGapMs: Math.max(0, ...gaps), gapsOver500Ms: gaps.filter((gap) => gap > 500).length, pcmBytes: pcm.length, decodeErrors };
        await fs.writeFile(`${output}.json`, `${JSON.stringify(metadata, null, 2)}\n`);
        process.stdout.write(`${JSON.stringify(metadata)}\n`);
    } finally {
        connection?.destroy();
        client.destroy();
    }
}

main().catch((error) => { process.stderr.write(`capture failed: ${error.code || error.name}\n`); process.exitCode = 1; });
