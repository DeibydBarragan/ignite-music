'use strict';

const { guildIdOf, watchUrl, VIDEO_ID } = require('./plugins-base');
const { cancelPrefetch } = require('./prefetch');
const history = require('./play-history');
const views = require('../ui/views');
const log = require('../core/logger').createLogger('playback-watch');
const watches = new WeakMap();
const sourceOf = song => song.stream?.playFromSource ? song : song.stream?.song;

function invalidate(song, clearUrl = false) {
    const source = sourceOf(song);
    const base = source?.plugin?.base;
    if (base?.infos) base.infos.delete(base.infoKey(guildIdOf(source), source.url));
    if (clearUrl && source?.stream) delete source.stream.url;
}

const normalized = text => String(text || '').normalize('NFKC').toLowerCase()
    .replace(/\s*\((official )?(audio|video|music video)\)\s*$/i, '').replace(/\s+/g, ' ').trim();

function compatible(song, candidate) {
    const source = sourceOf(song);
    return Boolean(VIDEO_ID.test(candidate?.id || '') && candidate.id !== source?.id && !candidate.isLive && !candidate.ageRestricted &&
        candidate.duration > 0 && song.duration > 0 && Math.abs(candidate.duration - song.duration) <= 3 &&
        normalized(song.name) && normalized(song.name) === normalized(candidate.name) &&
        normalized(song.uploader?.name) && normalized(song.uploader.name) === normalized(candidate.uploader?.name));
}

async function replacement(manager, queue, song, alternate, valid) {
    const source = sourceOf(song);
    if (!alternate) {
        invalidate(song);
        return source.plugin.getStreamURL(source);
    }
    if (source.plugin !== manager.youtube || song.isLive || source.isLive || !song.duration || !song.uploader?.name) return;
    const results = await manager.youtube.search(song.name + ' ' + song.uploader.name, 5, queue.id);
    const match = results.find(item => compatible(song, item));
    if (match && valid()) return manager.youtube.getStreamURL({ ...match, url: watchUrl(match.id), metadata: source.metadata });
}

async function bounded(task) {
    let timer;
    try {
        return await Promise.race([task, new Promise(resolve => {
            timer = setTimeout(() => resolve(null), 35000);
            timer.unref();
        })]);
    } finally { clearTimeout(timer); }
}

function active(queue) {
    const voice = queue.voice;
    const state = voice?.audioPlayer?.state;
    // DisTube handles disconnects, 4014 moves and bounded voice reconnects.
    // Never start a competing rejoin, or treat a disconnected player as bad media.
    return !queue.stopped && !queue.paused && !queue._manualUpdate &&
        (!voice?.connection || voice.connection.state?.status === 'ready') &&
        ['buffering', 'playing'].includes(state?.status) && state.resource === voice.stream?.audioResource;
}

async function recover(manager, queue, song, watch, resource) {
    const position = queue.currentTime || 0;
    const emitted = resource.playbackDuration;
    const valid = () => watches.get(queue) === watch && !manager.shuttingDown && manager.getQueue(queue.id) === queue &&
        queue.songs[0] === song && active(queue) && queue.voice.stream.audioResource === resource &&
        (queue.currentTime || 0) === position && resource.playbackDuration === emitted;
    while (valid() && watch.attempts < 2) {
        const alternate = watch.attempts++ === 1;
        let url;
        try {
            url = await bounded(replacement(manager, queue, song, alternate, valid));
        } catch (error) {
            log.debug({ guildId: queue.id, alternate, code: error.code }, 'Source recovery failed');
        }
        if (!url || !valid()) continue;
        try {
            await manager.withPlayLock(queue.id, async () => {
                if (!valid()) return;
                const source = sourceOf(song);
                const previousUrl = source.stream.url;
                source.stream.url = url;
                manager.diagnostics?.finish(queue, song, true, true);
                const at = song.isLive || source.isLive ? 0 : Math.max(0, Math.floor(position) - 2);
                try { await queue.seek(at); }
                catch (error) {
                    if (valid()) source.stream.url = previousUrl;
                    throw error;
                }
                manager.publishSync(queue.id);
            });
            return;
        } catch (error) {
            log.warn({ guildId: queue.id, code: error.code }, 'Could not resume audio');
        }
    }
    if (!valid()) return;
    await manager.withPlayLock(queue.id, async () => {
        if (!valid()) return;
        manager.diagnostics?.finish(queue, song, true, false);
        history.end(queue, 'interrupted', song);
        const text = manager.translator(queue.id)('musicplayer.track_could_not_play');
        queue.textChannel?.send(views.notice(text, { ephemeral: false })).catch(() => undefined);
        stopWatch(queue);
        if (queue.songs.length > 1 || (queue.autoplay && manager.smart?.fallback(queue, song))) {
            try { await queue.skip(); return; }
            catch { if (queue.songs[0] !== song || queue.stopped) return; }
        }
        await queue.stop();
    });
}

function stopWatch(queue) {
    clearInterval(watches.get(queue)?.timer);
    watches.delete(queue);
    cancelPrefetch(queue);
}

function startWatch(manager, queue, song, now = Date.now) {
    stopWatch(queue);
    if (!queue.voice?.audioPlayer || !song) return;
    const watch = { resource: null, progress: null, bytes: null, since: now(), attempts: 0, busy: false, timer: null };
    watches.set(queue, watch);
    const tick = async () => {
        if (watch.busy || watches.get(queue) !== watch) return;
        if (manager.shuttingDown || queue.stopped || queue.songs[0] !== song || manager.getQueue(queue.id) !== queue) {
            stopWatch(queue);
            return;
        }
        manager.prefetchNext(queue);
        if (queue.autoplay && queue.songs.length === 1) void manager.prefetchAutoplay?.(queue);
        else manager.smart?.clear(queue);
        const resource = queue.voice.stream?.audioResource;
        const progress = resource?.playbackDuration;
        const bytes = queue.voice.stream?.process?.stdout?.bytesRead;
        if (!resource || !active(queue) || resource !== watch.resource || watch.progress !== progress) {
            watch.resource = resource;
            watch.progress = progress;
            watch.bytes = bytes;
            watch.since = now();
            return;
        }
        if (now() - watch.since < 20000) return;
        watch.busy = true;
        try {
            const ffmpegStalled = bytes != null && bytes === watch.bytes;
            log.warn({ guildId: queue.id, ffmpegStalled }, 'Audio stalled');
            await recover(manager, queue, song, watch, resource);
        } finally {
            watch.since = now();
            watch.busy = false;
        }
    };
    watch.timer = setInterval(() => {
        void tick().catch(error => log.warn({ guildId: queue.id, code: error.code }, 'Playback check failed'));
    }, 4000);
    watch.timer.unref();
    return tick;
}

module.exports = { startWatch, stopWatch, compatible, invalidate };
