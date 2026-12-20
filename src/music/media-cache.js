'use strict';

// Low-priority loaders must not own the shared promise used by active playback.
function expiring(info) {
    if (!info?.url) return false;
    try {
        const expire = Number(new URL(info?.url).searchParams.get('expire'));
        return expire > 0 && expire * 1000 <= Date.now() + 30_000;
    } catch { return false; }
}

async function mediaInfo(cache, key, load, signal) {
    signal?.throwIfAborted();
    if (expiring(cache.get(key))) cache.delete(key);
    if (!signal) {
        const info = await cache.wrap(key, load);
        if (expiring(info)) cache.delete(key);
        return info;
    }
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const info = await load();
    signal.throwIfAborted();
    if (expiring(info)) return null;
    if (!cache.has(key)) cache.set(key, info);
    return info;
}

module.exports = { mediaInfo, expiring };
