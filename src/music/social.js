'use strict';

const { randomUUID } = require('node:crypto');
const { PermissionFlagsBits } = require('discord.js');
const { ApiError, ensureTrackId } = require('../api/contracts');
const { resolveRequester } = require('../core/user');
const log = require('../core/logger').createLogger('social');

const defaults = Object.freeze({ enabled: false, percent: 50, minimum: 2, adminSkip: true, requesterSkip: true, adminBalance: false });
const transitions = new Set(['previous', 'jump', 'replace']);
const requester = song => resolveRequester(song)?.id || song?.metadata?.requesterId;
const human = member => member?.user && !member.user.bot;
const admin = member => human(member) && Boolean(member.permissions?.has(PermissionFlagsBits.Administrator));

function fairOrder(songs) {
    const groups = new Map();
    for (const song of songs) {
        const id = requester(song);
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(song);
    }
    const ordered = [];
    for (let i = 0; groups.size; i++) {
        for (const [id, group] of groups) {
            ordered.push(group[i]);
            if (i + 1 === group.length) groups.delete(id);
        }
    }
    return ordered;
}

function listeners(queue) {
    const members = queue.voiceChannel?.members;
    return new Map([...(members?.values() || [])].filter(human).map(member => [member.id, member]));
}

class Social {
    constructor(music, store) {
        this.music = music;
        this.store = store;
        this.rounds = new WeakMap();
        this.undo = new WeakMap();
    }

    settings(id) { return this.store.get(id)?.settings ?? defaults; }

    error(id, code, status = 403) {
        return new ApiError(status, code, this.music.translator(id)('social.' + code));
    }

    async record(id, userId, action, value, settings) {
        if (!userId) return;
        const previous = this.store.get(id) ?? { settings: defaults, events: [] };
        const event = { userId, action, at: Date.now() };
        if (action === 'volume' && Number.isFinite(Number(value))) event.value = Number(value);
        try {
            await this.store.set(id, { settings: settings ?? previous.settings, events: [event, ...previous.events.slice(0, 99)] });
        } catch (err) {
            log.warn({ err }, 'Could not persist guild activity');
            if (settings) {
                await this.store.set(id, previous).catch(() => undefined);
                throw this.error(id, 'SAVE_FAILED', 503);
            }
        }
    }

    async requireAdmin(id, userId) {
        const guild = this.music.client.guilds.cache.get(id);
        const member = await guild?.members.fetch({ user: userId, force: true }).catch(() => null);
        if (!admin(member)) throw this.error(id, 'ADMIN_REQUIRED');
        return guild;
    }

    async administration(id, userId, settings) {
        const guild = await this.requireAdmin(id, userId);
        return this.music.withPlayLock(id, async () => {
            const queue = this.music.getQueue(id);
            if (settings) {
                const old = this.settings(id);
                const action = old.enabled === settings.enabled ? 'settings' : settings.enabled ? 'enable' : 'disable';
                await this.record(id, userId, action, null, settings);
                if (queue) this.rounds.delete(queue);
                this.sync(id);
            }
            const events = (this.store.get(id)?.events || []).map(event => ({
                ...event, name: guild.members.cache.get(event.userId)?.displayName ?? null,
            }));
            return { name: guild.name, settings: this.settings(id), events };
        });
    }

    sync(id) {
        this.music.refreshPanel(id);
        this.music.publishSync(id);
    }

    round(queue) {
        let round = this.rounds.get(queue);
        if (!round || round.song !== queue.songs[0]) {
            round = { id: randomUUID(), song: queue.songs[0], votes: new Set() };
            this.rounds.set(queue, round);
        }
        return round;
    }

    snapshot(queue) {
        const { enabled, minimum, percent, adminBalance } = this.settings(queue.id);
        const members = listeners(queue);
        const round = this.round(queue);
        for (const id of round.votes) if (!members.has(id)) round.votes.delete(id);
        return { enabled, roundId: round.id, votes: round.votes.size, listeners: members.size,
            required: Math.max(minimum, Math.ceil(members.size * percent / 100)),
            adminBalance, canUndo: !!this.savedOrder(queue) };
    }

    member(queue, userId) {
        const member = listeners(queue).get(userId);
        if (!member) throw this.error(queue.id, 'LISTENER_REQUIRED');
        return member;
    }

    async exempt(queue, userId) {
        const member = this.member(queue, userId);
        const settings = this.settings(queue.id);
        if (settings.requesterSkip && requester(queue.songs[0]) === userId) return true;
        if (!settings.adminSkip || !admin(member)) return false;
        // Voice members can remain cached after a Discord role is revoked.
        await this.requireAdmin(queue.id, userId);
        this.member(queue, userId);
        return true;
    }

    async guard(queue, userId, action, value) {
        const song = queue.songs[0];
        const end = action === 'seek' && song?.duration > 0 && Number(value) >= song.duration - 1;
        if ((!end && !transitions.has(action)) || !this.settings(queue.id).enabled) return;
        if (!await this.exempt(queue, userId)) throw this.error(queue.id, 'VOTE_REQUIRED');
        if (this.music.getQueue(queue.id) !== queue || queue.songs[0] !== song) throw this.error(queue.id, 'STALE', 409);
    }

    // Call only while holding the guild lock. The ballot is tied to a playback, not a video URL.
    async act(queue, userId, action, run, { roundId, value } = {}) {
        const id = queue.id;
        if (this.music.getQueue(id) !== queue) throw this.error(id, 'STALE', 409);
        await this.guard(queue, userId, action, value);
        let voted;
        if (action === 'skip') {
            const round = this.round(queue);
            if (roundId && round.id !== roundId) throw this.error(id, 'STALE', 409);
            const voting = this.settings(id).enabled;
            const direct = !voting || await this.exempt(queue, userId);
            if (this.music.getQueue(id) !== queue || this.round(queue) !== round) throw this.error(id, 'STALE', 409);
            if (!direct) {
                this.member(queue, userId);
                if (queue.songs.length <= 1 && !queue.autoplay) return run();
                const before = this.snapshot(queue);
                const added = !round.votes.has(userId);
                round.votes.add(userId);
                if (round.votes.size < before.required) {
                    this.sync(id);
                    if (added) await this.record(id, userId, 'vote');
                    const message = this.music.translator(id)('social.vote', { votes: round.votes.size, required: before.required });
                    return { ok: true, pendingVote: true, message };
                }
                voted = round.song;
            }
        }
        const result = await run();
        if (result?.ok || result?.success) {
            if (voted) this.music.smart?.record(id, voted, userId, 'votes', 1);
            await this.record(id, userId, action, value);
        }
        return result;
    }

    savedOrder(queue) {
        const saved = this.undo.get(queue);
        if (!saved || saved.current !== queue.songs[0] || saved.until < Date.now()) return null;
        const order = queue.songs.slice(1).map(ensureTrackId).filter(id => saved.ids.has(id));
        return order.length === saved.after.length && order.every((id, i) => id === saved.after[i]) ? saved : null;
    }

    async balance(queue, userId, restore) {
        this.member(queue, userId);
        if (this.settings(queue.id).adminBalance) {
            await this.requireAdmin(queue.id, userId);
            this.member(queue, userId);
            if (this.music.getQueue(queue.id) !== queue) throw this.error(queue.id, 'STALE', 409);
        }
        const songs = queue.songs.slice(1);
        const before = songs.map(ensureTrackId);
        let order;
        if (restore) {
            const saved = this.savedOrder(queue);
            if (!saved) throw this.error(queue.id, 'STALE', 409);
            const byId = new Map(songs.map(s => [ensureTrackId(s), s]));
            let i = 0;
            order = songs.map(s => saved.ids.has(ensureTrackId(s)) ? byId.get(saved.before[i++]) : s);
            this.undo.delete(queue);
        } else {
            order = fairOrder(songs);
            if (order.every((s, i) => songs[i] === s)) return { success: true, changed: false };
            this.undo.set(queue, { current: queue.songs[0], before, ids: new Set(before),
                after: order.map(ensureTrackId), until: Date.now() + 120000 });
        }
        queue.songs.splice(1, songs.length, ...order);
        this.music.changed(queue);
        return { success: true, changed: true };
    }
}

function perform(music, queue, userId, action, run, options = {}) {
    if (!music.social) return run();
    const roundId = action === 'skip' ? options.roundId ?? music.social.round(queue).id : undefined;
    return music.withPlayLock(queue.id, () => music.social.act(queue, userId, action, run, { ...options, roundId }));
}

async function interact(music, queue, interaction, name, run, options) {
    try {
        return await perform(music, queue, interaction.user.id, name, run, options);
    } catch (error) {
        if (error instanceof ApiError) return { ok: false, message: error.message };
        throw error;
    }
}

module.exports = { Social, fairOrder, perform, interact, defaults };
