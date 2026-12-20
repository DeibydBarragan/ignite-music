'use strict';

const { randomUUID } = require('node:crypto');
const history = require('./history');
const { resolveRequester } = require('../core/user');
const { isDevMode } = require('../core/dev-mode');
const log = require('../core/logger').createLogger('play-history');

// Discord AudioResource counts emitted media in ms, excluding pause time and
// seek offsets. Public history never identifies listeners. Private timing requires consent.
function audience(queue) {
    const channel = queue.voiceChannel || queue.voice?.channel;
    const states = channel?.guild?.voiceStates?.cache;
    if (!states || !channel.id) return null;
    for (const state of states.values()) {
        if (state.channelId === channel.id && state.member?.user?.bot === false && !state.deaf
            && !state.serverDeaf && !state.selfDeaf) return true;
    }
    return false;
}

function duration(resource) {
    const value = resource?.playbackDuration;
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function sample(play) {
    const now = duration(play.resource);
    if (now === null) return;
    const delta = Math.max(0, now - play.last);
    play.last = now;
    play.emitted += delta;
    if (delta && play.listeners) {
        for (const [token, key] of play.listeners) {
            const ms = (play.timing.get(token)?.ms || 0) + delta;
            play.timing.set(token, { key, ms });
        }
    }
    if (play.present) play.attended += delta;
    if (delta && play.present === null) play.unknown = true;
}

function snapshot(play) {
    sample(play);
    return {
        id: play.id, played_at: play.started,
        emitted_ms: play.measured ? play.emitted : null,
        audience_ms: play.measured && !play.unknown ? play.attended : null,
    };
}

function createTracker(save = history.recordPlay, listening) {
    const active = new WeakMap();
    const pending = new Set();

    function persist(queue, play, reason) {
        const data = { ...snapshot(play), end_reason: reason, ended_at: reason ? new Date().toISOString() : null };
        const job = Promise.all([
            play.saving.then(() => save(queue.id, play.song, data)),
            reason && play.listening?.finish(play),
        ])
            .catch(err => log.debug('History write failed: ' + err.message));
        play.saving = job;
        pending.add(job);
        void job.then(() => pending.delete(job));
    }

    function end(queue, reason, song) {
        const play = active.get(queue);
        if (!play || (song && song !== play.song)) return;
        active.delete(queue);
        play.player?.off?.('stateChange', play.change);
        persist(queue, play, reason);
    }

    function start(queue, song) {
        if (!song) return;
        const previous = active.get(queue);
        if (previous?.song === song) return;
        end(queue, 'skip');
        const user = resolveRequester(song);
        if (song.metadata?.devMode || (user?.id && isDevMode(user.id))) return;
        const resume = restored.get(song);
        restored.delete(song);
        const player = queue.voice?.audioPlayer;
        const resource = player?.state?.resource ?? queue.voice?.stream?.audioResource;
        const service = listening || (queue.voiceChannel || queue.voice?.channel)?.guild?.client?.music?.listening;
        const play = {
            listening: service, listeners: service?.eligible(queue), timing: new Map(),
            id: resume?.id ?? randomUUID(), started: resume?.played_at ?? new Date().toISOString(),
            emitted: resume?.emitted_ms ?? 0, attended: resume?.audience_ms ?? 0,
            present: audience(queue), unknown: !!resume && resume.audience_ms == null,
            resource, player, last: 0, measured: duration(resource) !== null || resume?.emitted_ms != null,
            saving: Promise.resolve(), song,
            change(oldState, next) {
                if (oldState.resource === next.resource || active.get(queue) !== play) return;
                sample(play);
                // A seek, filter change or recoverable cut replaces the resource.
                play.resource = queue.songs?.[0] === song ? next.resource : undefined;
                play.last = 0;
                if (duration(play.resource) !== null) play.measured = true;
            },
        };
        active.set(queue, play);
        player?.on?.('stateChange', play.change);
        persist(queue, play, null);
    }

    function presence(queue) {
        const play = active.get(queue);
        if (!play) return;
        sample(play);
        play.present = audience(queue);
        play.listeners = play.listening?.eligible(queue);
    }

    function checkpoint(queue) {
        const play = active.get(queue);
        if (play && queue.songs?.[0] === play.song) return snapshot(play);
    }

    async function drain() {
        if (!pending.size) return;
        let timer;
        try {
            await Promise.race([
                Promise.all([...pending]),
                new Promise(resolve => { timer = setTimeout(resolve, 2500); }),
            ]);
        } finally { clearTimeout(timer); }
    }
    return { start, end, presence, checkpoint, drain };
}

const restored = new WeakMap();
function restore(song, entry) {
    if (entry && /^[a-f0-9-]{36}$/i.test(entry.id) && Number.isFinite(Date.parse(entry.played_at))) {
        restored.set(song, entry);
    }
}

module.exports = { ...createTracker(), createTracker, restore };
