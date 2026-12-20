'use strict';

const { historyStore, isExcludedPlay } = require('./history');
const { isDevMode } = require('../core/dev-mode');
const { TTLCache } = require('../core/cache');
const norm = text => String(text || '').trim().toLowerCase();

function score(candidate, current, rows, signal) {
    const artist = norm(candidate.uploader?.name);
    const plays = rows.filter(row => row.song_id === String(candidate.id));
    const finished = plays.filter(row => row.end_reason === 'finished').length;
    const early = plays.filter(row => row.end_reason === 'skip' && row.emitted_ms != null &&
        row.emitted_ms < Math.min(30000, (row.duration || 120) * 250)).length;
    const frequent = artist ? rows.filter(row => norm(row.artist) === artist && row.end_reason === 'finished').length : 0;
    return {
        completions: Math.min(3, finished * 2),
        repeated: finished > 1 ? 2 : 0,
        favorites: Math.min(2, signal?.favorites || 0) * 5,
        artist: Math.min(3, Math.floor(frequent / 2)),
        early: -4 * Math.min(early, 3),
        voted: -6 * Math.min(signal?.votes || 0, 2),
        recent: rows.slice(0, 10).some(row => row.song_id === String(candidate.id)) ? -9 : 0,
        consecutive: artist && artist === norm(current.uploader?.name) ? -5 : 0,
    };
}

function createAutoplay(manager) {
    const signals = new TTLCache({ ttlMs: 6 * 3600_000, maxSize: 2000 });
    const contexts = new WeakMap();
    const ready = new WeakMap();
    const key = (id, song) => id + ':' + song.id;
    function record(id, song, userId, field, delta) {
        if (!id || !song?.id || song.metadata?.devMode || isDevMode(userId)) return;
        const k = key(id, song);
        const value = signals.get(k) || { favorites: 0, votes: 0 };
        value[field] = Math.max(0, Math.min(100, value[field] + delta));
        signals.set(k, value);
    }
    function rank(queue, current, candidates) {
        const seen = new Set([...queue.songs, ...(queue.previousSongs || []), current].map(s => String(s.id)));
        const rows = (historyStore.get(queue.id) || []).filter(row => !isExcludedPlay(row)).slice(0, 200);
        return candidates.filter(s => s?.id && !s.ageRestricted && !seen.has(String(s.id))).map(song => {
            const parts = score(song, current, rows, signals.get(key(queue.id, song)));
            return { song, total: Object.values(parts).reduce((a, b) => a + b, 0) };
        }).sort((a, b) => b.total - a.total).map(item => item.song);
    }
    // DisTube asks the source plugin for related songs on natural finish and skip.
    // Share the provider call with error recovery, but rank again at consumption.
    for (const plugin of new Set([manager.youtube, manager.spotify, manager.generic])) {
        if (!plugin?.getRelatedSongs) continue;
        const original = plugin.getRelatedSongs.bind(plugin);
        plugin.getRelatedSongs = async source => {
            const ctx = contexts.get(source);
            if (!ctx || !ctx.queue.autoplay) return original(source);
            if (!ctx.request) ctx.request = Promise.resolve().then(() => original(source));
            try {
                const items = await ctx.request;
                if (!items?.length) ctx.request = null;
                return rank(ctx.queue, ctx.song, items || []);
            } catch (error) {
                ctx.request = null;
                throw error;
            }
        };
    }
    async function prefetch(queue) {
        const song = queue?.songs?.[0];
        if (!song || !queue.autoplay || queue.songs.length > 1 || ready.get(queue)?.song === song) return;
        clear(queue);
        const entry = { song, candidates: [] };
        ready.set(queue, entry);
        for (const source of new Set([song, song.stream?.song])) {
            if (!source?.plugin?.getRelatedSongs) continue;
            contexts.set(source, { queue, song });
            try {
                const items = await source.plugin.getRelatedSongs(source);
                if (ready.get(queue) !== entry || queue.stopped || queue.songs[0] !== song) return;
                entry.candidates = rank(queue, song, items || []);
                if (entry.candidates.length) break;
            } catch { /* Let DisTube retry through the provider on finish. */ }
        }
    }
    function clear(queue) {
        const song = ready.get(queue)?.song;
        if (song) {
            contexts.delete(song);
            contexts.delete(song.stream?.song);
        }
        ready.delete(queue);
    }
    function fallback(queue, song) {
        const entry = ready.get(queue);
        if (!entry || entry.song !== song) return;
        return rank(queue, song, entry.candidates)[0];
    }
    return { record, prefetch, clear, fallback };
}

module.exports = { score, createAutoplay };
