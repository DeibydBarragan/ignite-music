'use strict';

const fs = require('node:fs');
const { Events: DisTubeEvents } = require('distube');
const config = require('../config');
const views = require('../ui/views');
const history = require('./play-history');
const { startWatch, stopWatch, invalidate } = require('./playback-watch');
const panel = require('./panel');
const presence = require('./presence');
const { installPlaybackLeveling } = require('./playback-leveling');
const log = require('../core/logger').createLogger('music');
const { voiceReceiver, dispatchVoiceCommand } = require('../voice');

/**
 * ffmpeg: FFMPEG_PATH > ffmpeg-static (if installed) > ffmpeg on PATH.
 */
function resolveFfmpeg() {
    if (config.ffmpegPath) return config.ffmpegPath;
    try {
        const bundled = require('ffmpeg-static');
        if (bundled && fs.existsSync(bundled)) return bundled;
    } catch {
        // optional dependency not installed
    }
    return 'ffmpeg';
}

/**
 * Wire DisTube lifecycle events to panel, presence, session store and SSE.
 */
function bindDisTubeEvents(manager) {
    const d = manager.distube;
    require('./desktop-diagnostics').bind(manager, DisTubeEvents);
    const smart = manager.smart = require('./smart-autoplay').createAutoplay(manager);
    manager.prefetchAutoplay = smart.prefetch;
    voiceReceiver.setCommandHandler((payload) => dispatchVoiceCommand(manager, payload));
    voiceReceiver.setClient(manager.client);
    voiceReceiver.on('error', (err) => log.warn({ err }, 'Voice receiver error'));

    const undeafenVoice = async (voice, connection, guildId) => {
        try {
            if (voice && typeof voice.setSelfDeaf === 'function') {
                voice.setSelfDeaf(false);
            } else if (connection && typeof connection.rejoin === 'function') {
                connection.rejoin({ ...connection.joinConfig, selfDeaf: false });
            }
        } catch (err) {
            log.warn({ err: err.message }, 'Failed to undeafen voice connection');
        }

        try {
            const guild = manager.client.guilds.cache.get(guildId);
            const me = guild?.members?.me;
            if (me?.voice?.serverDeaf && typeof me.voice.setDeaf === 'function') {
                await me.voice.setDeaf(false, 'Voice commands enabled');
                log.info({ guildId }, 'Removed server deafen from bot member');
            }
        } catch (err) {
            log.warn({ err: err.message, guildId }, 'Could not remove server deafen (might lack DEAFEN_MEMBERS permission)');
        }
    };

    const attachVoice = (guildId, voice) => {
        const distubeVoice = voice || manager.distube.voices.get(guildId);
        const connection = distubeVoice?.connection;
        if (connection) {
            if (connection.state?.status === 'ready') {
                void undeafenVoice(distubeVoice, connection, guildId);
            } else if (typeof connection.on === 'function') {
                const onStateChange = (_oldState, newState) => {
                    if (newState?.status === 'ready') {
                        connection.removeListener?.('stateChange', onStateChange);
                        void undeafenVoice(distubeVoice, connection, guildId);
                    }
                };
                connection.on('stateChange', onStateChange);
            }

            voiceReceiver.attach(guildId, connection, { client: manager.client });
        }
    };

    d.on(DisTubeEvents.INIT_QUEUE, (queue) => {
        queue.volume = config.bot.defaultVolume;
        if ((config.bot.playbackLeveling || config.bot.introTrim.enabled) &&
            !installPlaybackLeveling(queue, config.bot.playbackLeveling, config.bot.introTrim)) {
            log.error(`[${queue.id}] Could not install playback leveling`);
        }
        presence.clearLeave(manager.state(queue.id));
        attachVoice(queue.id, queue.voice);
    });

    d.on(DisTubeEvents.PLAY_SONG, (queue, song) => {
        manager.social?.rounds.delete(queue);
        manager.social?.undo.delete(queue);
        if (song?._originalRepeatMode !== undefined) {
            queue.repeatMode = song._originalRepeatMode;
            delete song._originalRepeatMode;
        }
        if (song?.timing) {
            const { requestedAt, resolvedAt } = song.timing;
            delete song.timing;
            const source = song.source;
            log.info(`Playing "${song.name}" from ${source}: found in ${((resolvedAt - requestedAt) / 1000).toFixed(1)}s, audio after ${((Date.now() - requestedAt) / 1000).toFixed(1)}s`);
        }
        presence.clearLeave(manager.state(queue.id));
        manager.sendPanel(queue);
        panel.startRefresh(manager, queue);
        startWatch(manager, queue, song);
        manager.prefetchNext(queue);
        smart.clear(queue);
        if (queue.autoplay && song && queue.songs.length === 1) void smart.prefetch(queue);
        history.start(queue, song);
        if (!manager.shuttingDown) manager.sessions.save(queue).catch((error) => log.warn(`Could not save session ${queue.id}: ${error.message}`));
        manager.publishSync(queue.id);

        attachVoice(queue.id, queue.voice);
    });

    d.on(DisTubeEvents.FINISH_SONG, (queue, song) => {
        if (!song || !queue || queue.stopped) return;
        stopWatch(queue);
        const playedSeconds = Math.floor(queue.currentTime || 0);
        const totalSeconds = Number(song.duration) || 0;
        const hadSource = playedSeconds >= 5 || Boolean(queue.voice?.stream?.audioResource);
        const wasPremature = !manager.shuttingDown && !song.isLive && totalSeconds > 30 &&
            hadSource && playedSeconds < (totalSeconds - 12);
        const retryCount = song._cutRetries || 0;
        manager.diagnostics?.finish(queue, song, wasPremature, wasPremature && retryCount < 1);

        if (wasPremature && retryCount < 1) {
            invalidate(song, true);
            song._cutRetries = retryCount + 1;
            const seekTarget = Math.max(0, playedSeconds - 2);
            log.warn(`[${queue.id}] "${song.name}" finished prematurely at ${playedSeconds}s of ${totalSeconds}s. Auto-recovering with seek to ${seekTarget}s...`);

            // Temporarily set repeatMode to SONG (1) so DisTube keeps this song at index 0
            song._originalRepeatMode = queue.repeatMode;
            queue.repeatMode = 1;
            queue._beginTime = seekTarget;

            if (queue.textChannel && !manager.shuttingDown) {
                const t = manager.translator(queue.id);
                const isEs = t?.lang === 'es';
                const msg = isEs ? `⚠️ La reproducción de **${song.name}** se interrumpió a los ${playedSeconds}s. Reanudando automáticamente...` : `⚠️ Playback of **${song.name}** was interrupted at ${playedSeconds}s. Resuming automatically...`;
                queue.textChannel.send(views.notice(msg, { ephemeral: false })).catch(() => undefined);
            }
        } else {
            if (wasPremature && queue.repeatMode === 1) queue.repeatMode = 0; // Prevent a broken track looping forever.
            if (!wasPremature) delete song._cutRetries;
            history.end(queue, wasPremature ? 'interrupted' : 'finished', song);
        }
    });

    const onQueueChange = (queue) => manager.changed(queue);
    d.on(DisTubeEvents.ADD_SONG, onQueueChange);
    d.on(DisTubeEvents.ADD_LIST, onQueueChange);

    d.on(DisTubeEvents.FINISH, (queue) => {
        manager.endPanel(queue.id, { titleKey: 'musicplayer.queue_completed', descriptionKey: 'musicplayer.queue_completed_desc' });
        presence.scheduleLeave(manager, queue.id);
        manager.publishSync(queue.id);
    });

    d.on(DisTubeEvents.DISCONNECT, (queue) => {
        history.end(queue, manager.shuttingDown ? 'shutdown' : 'disconnect');
        voiceReceiver.detach(queue.id);
        manager.endPanel(queue.id, { titleKey: 'musicmanager.playback_ended' });
        manager.publishSync(queue.id);
    });

    d.on(DisTubeEvents.DELETE_QUEUE, (queue) => {
        stopWatch(queue);
        smart.clear(queue);
        history.end(queue, manager.shuttingDown ? 'shutdown' : 'stop');
        voiceReceiver.detach(queue.id);
        const state = manager.state(queue.id);
        clearTimeout(state.empty);
        state.empty = null;
        state.pausedForEmpty = false;
        panel.stopRefresh(state);
        if (!manager.shuttingDown) manager.sessions.remove(queue.id);
        manager.publishSync(queue.id);
    });

    d.on(DisTubeEvents.NO_RELATED, (queue) => {
        const t = manager.translator(queue.id);
        queue.textChannel?.send(views.notice(t('ui.no_related'), { ephemeral: false })).catch(() => undefined);
    });

    d.on(DisTubeEvents.ERROR, (error, queue, song) => {
        if (queue && song) {
            stopWatch(queue);
            if (song._originalRepeatMode !== undefined) {
                queue.repeatMode = song._originalRepeatMode;
                delete song._originalRepeatMode;
                queue._beginTime = 0;
            }
            history.end(queue, 'error', song);
        }
        // DisTube emits ERROR before deciding whether to stop an empty queue.
        // Add a prefetched candidate synchronously so its own handler continues
        // playback on the same voice queue instead of removing it.
        const candidate = queue && song && smart.fallback(queue, song);
        if (candidate && !manager.shuttingDown && queue.autoplay && !queue.stopped && queue.songs.length === 0) {
            smart.clear(queue);
            try {
                candidate.autoplay = true;
                queue.addToQueue(candidate);
                log.info(`[${queue.id}] Recovered playback error with prefetched autoplay track "${candidate.name}"`);
            } catch (prefetchError) {
                log.warn(`[${queue.id}] Could not enqueue prefetched autoplay track: ${prefetchError.message}`);
            }
        }
        // ffmpeg only reports "exited with code 1"; the relay knows what yt-dlp said.
        const played = song?.stream?.playFromSource ? song : song?.stream?.song;
        const cause = manager.relay.errorFor(played?.stream?.url);
        const detail = cause?.message || error?.message || 'Unknown playback error';
        log.error(`[${queue?.id ?? '?'}] ${song ? `${song.name}: ` : ''}${detail}`);
        if (error?.stack) log.debug(error.stack);
        if (cause?.stderr) log.warn(`[yt-dlp stderr] ${cause.stderr.trim()}`);

        if (!queue?.textChannel || manager.shuttingDown) return;
        const t = manager.translator(queue.id);
        const header = song ? `${t('musicplayer.track_could_not_play')} **${song.name}**\n` : '';
        const key = manager.explainError(cause || error, Date.now() - 60_000);
        const extra = key === 'errors.unknown' ? `\n-# Detalle: ${detail.slice(0, 200)}` : '';
        queue.textChannel.send(views.notice(`${header}${t(key)}${extra}`, { ephemeral: false })).catch(() => undefined);
    });

    if (config.debug) {
        d.on(DisTubeEvents.DEBUG, (message) => log.debug(message));
        d.on(DisTubeEvents.FFMPEG_DEBUG, (message) => log.debug(message));
    }
}

module.exports = { bindDisTubeEvents, resolveFfmpeg };
