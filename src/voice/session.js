'use strict';

const { Playlist } = require('distube');
const { bot } = require('../config');
const { historyStore, isExcludedPlay } = require('../music/history');
const { remaining } = require('../music/playback');
const { watchUrl } = require('../music/plugins-base');
const { parsePlan, library, eligible, ranker, validId } = require('./session-plan');
const { normalizeText } = require('./wake-words');

const busy = new Set();

function checkChannel(manager, member, channelId, guildId, snapshot) {
    const channel = member?.voice?.channel;
    const me = channel?.guild?.members?.me;
    const queue = manager.getQueue(guildId);
    if (!channelId || channel?.id !== channelId || channel.guild.id !== guildId || member.user?.bot
        || me?.voice?.channelId !== channelId || !channel.permissionsFor(me)?.has(['Connect', 'Speak'])
        || !channel.permissionsFor(member)?.has(['Connect', 'Speak'])) throw Error('VOICE_PERMISSION');
    if (queue !== snapshot.queue || queue?.stopped || queue?.repeatMode
        || (queue && queue.voiceChannel?.id !== channelId)
        || (queue?.songs.length ?? 0) !== snapshot.songs.length
        || snapshot.songs.some((song, i) => queue.songs[i] !== song)) throw Error('VOICE_QUEUE_CHANGED');
    return channel;
}

async function candidates(youtube, guildId, plan, current, ids, rank) {
    const search = query => youtube.search(query, 30, guildId);
    const related = id => youtube.getRelatedSongs({ id, metadata: { guildId } });
    if (plan.source === 'current') {
        const seed = current?.stream?.song || current;
        if (!validId(seed?.id)) return {};
        return { pool: rank(await related(seed.id)) };
    }
    if (['favorites', 'playlist'].includes(plan.source)) {
        const lists = await Promise.allSettled(ids.slice(0, 3).map(related));
        return { pool: rank(lists.flatMap(list => list.value || [])) };
    }
    const artist = plan.start || (plan.source === 'artist' ? plan.name : null);
    const [main, opening, ending] = await Promise.all([
        search(plan.name + ' canciones'),
        plan.start ? search(plan.start + ' ' + plan.name) : [],
        plan.calm ? search(plan.name + ' suave tranquila') : [],
    ]);
    const first = artist && rank(plan.start ? opening : main).find(song =>
        normalizeText(song.uploader?.name).includes(artist) || normalizeText(song.name).includes(artist));
    if (artist && !first) return {};
    const seed = first || rank(main)[0];
    const extra = seed ? await related(seed.id).catch(() => []) : [];
    return { first, last: rank(ending)[0], pool: rank([...main, ...extra]) };
}

// Resolve the actual audio format before touching playback. Two concurrent lookups at most.
async function resolvePlan(youtube, options, plan, candidates, capacity, deadline, validate = () => {}) {
    const { first, last, pool } = candidates;
    if (!pool || (plan.calm && !last) || (first && first.id === last?.id)) return [];
    const seen = new Set();
    const resolve = async item => {
        if (!item || seen.has(item.id) || Date.now() > deadline) return null;
        seen.add(item.id);
        const song = await youtube.resolve(watchUrl(item.id), options).catch(() => null);
        return song?.id === item.id && eligible(song) ? song : null;
    };
    const [start, end] = await Promise.all([resolve(first), resolve(last)]);
    if ((first && !start) || (last && !end)) return [];
    const songs = start ? [start] : [];
    const limit = Math.min(capacity, plan.seconds ? 36 : 8) - Number(Boolean(end));
    let total = (start?.duration || 0) + (end?.duration || 0);
    const target = plan.seconds || Infinity;
    for (let i = 0; i < pool.length && songs.length < limit && total < target && seen.size < 40; i += 2) {
        if (Date.now() > deadline) return [];
        validate();
        const batch = pool.slice(i, i + 2).filter(item => total + item.duration <= target * 1.1);
        for (const song of await Promise.all(batch.map(resolve))) {
            if (!song || songs.length >= limit || total >= target || total + song.duration > target * 1.1) continue;
            songs.push(song);
            total += song.duration;
        }
    }
    if (end) songs.push(end);
    if (plan.seconds && (total < target * 0.9 || total > target * 1.1)) return [];
    return songs.length >= 2 && songs.length <= capacity && Date.now() <= deadline ? songs : [];
}

async function enqueueSession(manager, { member, channelId, guildId, commandId, query, isActive = () => true }) {
    const plan = parsePlan(commandId, query);
    if (!plan || busy.has(guildId)) throw Error('VOICE_PLAN_UNAVAILABLE');
    const queue = manager.getQueue(guildId);
    const snapshot = { queue, songs: [...(queue?.songs || [])] };
    const validateQueue = () => {
        if (!isActive()) throw Error('VOICE_INACTIVE');
        return checkChannel(manager, member, channelId, guildId, snapshot);
    };
    const voiceChannel = validateQueue();
    const capacity = Math.min(bot.maxPlaylistSize, remaining(manager, guildId));
    if (capacity < 2) throw Error('VOICE_QUEUE_FULL');
    busy.add(guildId);
    try {
        const deadline = Date.now() + 90000;
        await historyStore.initialize();
        const rows = (historyStore.get(guildId) || []).filter(row => !isExcludedPlay(row));
        const ids = ['dj', 'favorites', 'playlist'].includes(plan.source)
            ? await library(plan, member.id).catch(() => []) : [];
        const ranked = ranker(plan, queue, rows, ids);
        const pool = await candidates(manager.youtube, guildId, plan, snapshot.songs[0], ids, ranked);
        validateQueue();
        const songs = await resolvePlan(manager.youtube, { member, metadata: { guildId } }, plan, pool, capacity, deadline, validateQueue);
        if (!songs.length) throw Error('VOICE_NO_MATCH');
        validateQueue();
        const albumPlaylist = new Playlist({
            source: 'youtube', id: songs[0].id, name: 'Ignite Voice', songs, url: songs[0].url,
        });
        await manager.play({ voiceChannel, member, textChannel: queue?.textChannel || null,
            query: songs[0].url, albumPlaylist, validateQueue });
        return { count: songs.length, seconds: songs.reduce((sum, song) => sum + song.duration, 0) };
    } finally {
        busy.delete(guildId);
    }
}

module.exports = { enqueueSession, resolvePlan, candidates, checkChannel };
