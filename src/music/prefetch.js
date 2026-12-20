'use strict';

const { RepeatMode } = require('distube');
const log = require('../core/logger').createLogger('prefetch');
const pending = new WeakMap();

function cancelPrefetch(queue) {
    const job = pending.get(queue);
    if (!job) return;
    pending.delete(queue);
    job.controller.abort();
}

async function prepare(manager, queue, next, signal) {
    if (next.stream?.playFromSource) {
        if (!next.stream.url) await next.plugin?.prefetch?.(next, signal);
    } else if (next.stream && !next.stream.song && next.plugin?.createSearchQuery) {
        const query = await next.plugin.createSearchQuery(next);
        if (query && !signal.aborted) await manager.youtube.prefetchQuery(query, queue.id, signal);
    }
}

function prefetchNext(manager, queue) {
    const [current, next] = queue.songs;
    const existing = pending.get(queue);
    if (!next || current.isLive || queue.stopped || queue.paused || manager.shuttingDown ||
        queue.repeatMode === RepeatMode.SONG) return cancelPrefetch(queue);
    const remaining = current.duration - (queue.currentTime || 0);
    // The playback watchdog checks progress every four seconds, including after a seek.
    if (remaining > 45) return cancelPrefetch(queue);
    if (existing?.current === current && existing?.next === next) return;
    cancelPrefetch(queue);
    const job = { current, next, controller: new AbortController() };
    pending.set(queue, job);
    const { signal } = job.controller;
    void prepare(manager, queue, next, signal).catch(error => {
        if (!signal.aborted) log.debug(`Prefetch failed: ${error.message}`);
    });
}

module.exports = { prefetchNext, cancelPrefetch };
