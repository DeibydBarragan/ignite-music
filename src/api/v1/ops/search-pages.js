'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { innertube } = require('../../../config');
const { searchBatch } = require('../../../music/innertube-search');
const { ApiError, serializePlaylist, serializeTrack } = require('../../contracts');

const TTL_MS = 15 * 60_000;
const MAX_REQUEST_MS = 7000; // Leave headroom for the dashboard's 8s timeout.
const tokenHash = token => createHash('sha256').update(token).digest('base64url');

function providerError(error) {
    if (error.status === 429) return new ApiError(429, 'PROVIDER_RATE_LIMIT', 'Search provider rate limit reached.');
    if (error.name === 'TimeoutError' || error.status === 504 || /timed out/i.test(error.message)) {
        return new ApiError(504, 'PROVIDER_TIMEOUT', 'Search provider timed out.');
    }
    return new ApiError(502, 'PROVIDER_ERROR', 'Search provider unavailable.');
}

async function loadBatch(load, music, input, token, remaining) {
    const { type, q, limit } = input;
    try {
        return await load({ q, type, token, timeoutMs: Math.min(3500, remaining) });
    } catch (error) {
        const failure = providerError(error);
        const playlist = type === 'playlist';
        const method = playlist ? 'searchPlaylists' : 'search';
        // Never mix providers in a continuation or retry a rate-limited search.
        if (token || failure.status === 429 || !music.youtube?.[method]) throw failure;
        try {
            const flat = await music.youtube[method](q, limit, null, { queueTimeoutMs: 250, timeoutMs: 3000 });
            const results = flat.slice(0, limit).map(row => playlist ? serializePlaylist(row) : serializeTrack(row));
            if (results.some(row => row?.id)) return { results, token: null };
        } catch (fallbackError) {
            const mapped = providerError(fallbackError);
            if (mapped.status !== 502) throw mapped;
        }
        throw failure;
    }
}

// Build the next state in isolation. A timeout after reading leftovers must
// leave the original cursor fully retryable, including its deduplication sets.
async function fillPage(load, music, input, state, identify) {
    const { limit } = input;
    const pending = [...(state?.pending || [])];
    const seen = state?.seen || new Set();
    const used = state?.used || new Set();
    const added = new Set();
    const consumed = new Set();
    let token = state?.token || null;
    let metadata = state?.metadata;
    const deadline = Date.now() + MAX_REQUEST_MS;
    let empty = 0;
    let first = !state;
    while (pending.length < limit && (first || token)) {
        const remaining = deadline - Date.now();
        if (remaining < 1) break;
        const batch = await load(music, input, token, remaining, metadata);
        metadata = batch.metadata ?? metadata;
        if (token) consumed.add(tokenHash(token));
        const before = pending.length;
        for (const row of batch.results) {
            const id = identify(row, input);
            if (!id || seen.has(id) || added.has(id)) continue;
            added.add(id);
            pending.push(row);
        }
        if (!first && before === pending.length) empty++;
        first = false;
        token = batch.token || null;
        if (token) {
            const hash = tokenHash(token);
            if (used.has(hash) || consumed.has(hash)) token = null;
        }
        // A short/empty page with a cursor allows manual continuation.
        if (empty >= 2) break;
    }
    // Commit only after all provider calls succeeded, without copying the
    // entire search history for each page.
    for (const id of added) seen.add(id);
    for (const hash of consumed) used.add(hash);
    const results = pending.splice(0, limit);
    const next = token || pending.length ? { pending, seen, used, token, metadata } : null;
    return { results, next, metadata };
}

function createPager({ load, identify, now = Date.now, capacity = 500 }) {
    // Only the frontier holds provider state. Completed pages hold immutable
    // replies, so retries never consume the next cursor or copy its history.
    const cache = new Map();
    const inflight = new Map();

    function save(key, entry) {
        cache.delete(key);
        cache.set(key, { ...entry, expires: now() + TTL_MS });
        while (cache.size > capacity) cache.delete(cache.keys().next().value);
    }

    function lookup(key) {
        const entry = cache.get(key);
        if (!entry || entry.expires <= now()) {
            cache.delete(key);
            return null;
        }
        return entry;
    }

    return async function searchPage(music, input) {
        const { type, q, limit, cursor } = input;
        const scope = JSON.stringify([type, q?.trim().toLowerCase(), input.artistId, input.albumId, input.kind,
            limit, innertube.hl, innertube.gl]);
        const query = q === undefined ? {} : { query: q };
        const key = cursor || scope;
        const entry = lookup(key);
        if (cursor && !entry) throw new ApiError(410, 'CURSOR_EXPIRED', 'Refresh the search to continue.');
        if (entry && entry.scope !== scope) throw new ApiError(400, 'INVALID_CURSOR', 'Cursor does not match this search.');
        if (entry?.reply) {
            const child = entry.reply.nextCursor;
            const successor = child && lookup(child);
            if (!child || successor) {
                save(key, entry);
                if (successor) save(child, successor);
                return { ...query, ...entry.reply };
            }
            // Do not serve a cached first page pointing to an evicted cursor.
            if (cursor) {
                cache.delete(scope);
                throw new ApiError(410, 'CURSOR_EXPIRED', 'Refresh the search to continue.');
            }
        }

        if (!inflight.has(key)) {
            const task = fillPage(load, music, input, entry?.state, identify).then(({ results, next, metadata }) => {
                const nextCursor = next ? randomBytes(24).toString('base64url') : null;
                const reply = { results, nextCursor };
                if (metadata?.album) reply.album = metadata.album;
                save(key, { scope, reply });
                if (next) save(nextCursor, { scope, state: next });
                return reply;
            }).finally(() => inflight.delete(key));
            inflight.set(key, task);
        }
        return { ...query, ...await inflight.get(key) };
    };
}

function createPagedSearch({ load = searchBatch, ...options } = {}) {
    return createPager({
        ...options,
        identify: row => row?.id,
        load: (music, input, token, remaining) => loadBatch(load, music, input, token, remaining),
    });
}

module.exports = { createPagedSearch, createPager, providerError };
