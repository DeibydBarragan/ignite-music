'use strict';

const path = require('node:path');
const { Song } = require('distube');
const config = require('../config');
const history = require('./play-history');
const { JsonStore } = require('../core/store');
const { resolveRequester, requesterName } = require('../core/user');

const MAX_AGE_MS = 30 * 60_000;

/**
 * Saves each guild's queue so playback resumes where it stopped after a restart or crash.
 */
class SessionStore {
    constructor(plugins, dir = path.join(config.dataDir, 'sessions')) {
        this.store = new JsonStore(dir);
        this.plugins = plugins; // { key: pluginInstance }
        // Warm the in-memory cache before the first restore/load during startup.
        this.store.initialize().catch(() => undefined);
    }

    pluginKey(plugin) {
        return Object.keys(this.plugins).find((key) => this.plugins[key] === plugin) || null;
    }

    serializeSong(song) {
        const user = resolveRequester(song);
        const isBot = Boolean(song.member?.user?.bot || user?.bot);
        return {
            plugin: this.pluginKey(song.plugin),
            source: song.source,
            playFromSource: Boolean(song.stream?.playFromSource),
            id: song.id,
            name: song.name,
            url: song.url,
            duration: song.duration,
            isLive: Boolean(song.isLive),
            thumbnail: song.thumbnail,
            uploader: { name: song.uploader?.name, url: song.uploader?.url },
            ageRestricted: Boolean(song.ageRestricted),
            requesterId: song.metadata?.requesterId || (isBot ? null : user?.id),
            requesterUser: song.metadata?.requesterUser || (user ? {
                id: user.id,
                username: requesterName(song, user),
                avatar: typeof (song.member?.displayAvatarURL || user?.displayAvatarURL) === 'function'
                    ? (song.member?.displayAvatarURL?.() || user?.displayAvatarURL?.())
                    : (user.avatar || null),
                bot: isBot,
            } : null),
            autoplay: isBot || Boolean(song.autoplay),
            devMode: Boolean(song.metadata?.devMode),
        };
    }

    serialize(queue) {
        return {
            playback: this.pluginKey(queue.songs[0]?.plugin) && queue.songs[0]?.url ? history.checkpoint(queue) : undefined,
            voiceChannelId: queue.voiceChannel?.id || queue.voice?.channelId || null,
            textChannelId: queue.textChannel?.id || null,
            songs: queue.songs.slice(0, config.bot.maxQueueSize).map((song) => this.serializeSong(song)).filter((song) => song.plugin && song.url),
            position: Math.floor(queue.currentTime || 0),
            volume: queue.volume,
            repeatMode: queue.repeatMode,
            autoplay: queue.autoplay,
            filters: queue.filters.names,
            paused: queue.paused,
            savedAt: Date.now(),
        };
    }

    /**
     * Persist (or clear, when the queue is empty) the guild session.
     * Always resolves to a boolean: true when a session was written.
     */
    async save(queue) {
        if (!queue?.songs?.length) {
            await this.store.delete(queue.id);
            return false;
        }
        await this.store.set(queue.id, this.serialize(queue));
        return true;
    }

    remove(guildId) {
        return this.store.delete(guildId);
    }

    load(guildId) {
        const data = this.store.get(guildId);
        if (!data || !Array.isArray(data.songs) || !data.songs.length) return null;
        if (Date.now() - (data.savedAt || 0) > MAX_AGE_MS) return null;
        return data;
    }

    guildIds() {
        return this.store.keys();
    }

    /**
     * Rebuild DisTube songs without any network request.
     */
    buildSongs(data, guild) {
        const me = guild.members.me;
        return data.songs
            .filter((item) => this.plugins[item.plugin])
            .map((item) => {
                const member = item.autoplay ? me : guild.members.cache.get(item.requesterId);
                const song = new Song({
                    plugin: this.plugins[item.plugin],
                    source: item.source || item.plugin,
                    playFromSource: item.playFromSource,
                    id: item.id,
                    name: item.name,
                    url: item.url,
                    duration: item.duration,
                    isLive: item.isLive,
                    thumbnail: item.thumbnail,
                    uploader: item.uploader,
                    ageRestricted: item.ageRestricted,
                }, { member: member || undefined, metadata: { requesterId: item.requesterId, requesterUser: item.requesterUser, guildId: guild.id, devMode: item.devMode } });
                if (item === data.songs[0]) history.restore(song, data.playback);
                return song;
            });
    }

    drain() {
        return this.store.drain();
    }
}

module.exports = { SessionStore, MAX_AGE_MS };
