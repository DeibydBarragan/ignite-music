'use strict';

const { randomUUID } = require('node:crypto');
const { isDevMode } = require('../core/dev-mode');
const log = require('../core/logger').createLogger('listening');

class Listening {
    constructor(store) {
        this.store = store;
        this.pending = new Map();
    }

    serial(key, operation) {
        const job = (this.pending.get(key) || Promise.resolve()).catch(() => {}).then(operation);
        this.pending.set(key, job);
        return job.finally(() => {
            if (this.pending.get(key) === job) this.pending.delete(key);
        });
    }

    read(guildId, userId) {
        return this.store.get(guildId + '_' + userId);
    }

    configure(guildId, userId, enabled, refresh) {
        const key = guildId + '_' + userId;
        return this.serial(key, async () => {
            if (!enabled) await this.store.delete(key);
            else if (!this.store.get(key)) {
                try {
                    await this.store.set(key, { token: randomUUID(), rows: [], truncated: false });
                } catch (error) {
                    await this.store.delete(key);
                    throw error;
                }
            }
            refresh();
            return { enabled };
        });
    }

    eligible(queue) {
        const channel = queue.voiceChannel || queue.voice?.channel;
        const people = new Map();
        for (const state of channel?.guild?.voiceStates?.cache?.values() || []) {
            if (!state.id || state.channelId !== channel.id || state.member?.user?.bot !== false ||
                state.deaf || state.serverDeaf || state.selfDeaf || isDevMode(state.id)) continue;
            const key = queue.id + '_' + state.id;
            const token = this.store.get(key)?.token;
            if (token) people.set(token, key);
        }
        return people;
    }

    async finish(play) {
        const { song } = play;
        await Promise.all([...play.timing].map(([token, { key, ms }]) => this.serial(key, async () => {
            const consent = this.store.get(key);
            // Revoke and re-enable creates a new token. Never revive old measurements.
            if (consent?.token !== token) return;
            const previous = consent.rows.find(row => row.id === play.id);
            const rows = [{
                id: play.id, played_at: play.started, emitted_ms: (previous?.emitted_ms || 0) + ms,
                song_id: song.id || '', title: song.name, artist: song.uploader?.name, album_art: song.thumbnail || null,
            }, ...consent.rows.filter(row => row.id !== play.id)];
            await this.store.set(key, {
                token, rows: rows.slice(0, 10000), truncated: consent.truncated || rows.length > 10000,
            });
        }).catch(err => log.warn('Listening write failed: ' + err.message))));
    }
}

module.exports = { Listening };
