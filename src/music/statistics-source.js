'use strict';

const { supabase } = require('../core/supabase');
const { historyStore } = require('./history');

const limit = 10000;
const fields = 'id,played_at,song_id,title,artist,album_art,user_id,username';
const cache = new Map();

async function fetchRows(guildId, db, legacy = false, signal = AbortSignal.timeout(3600)) {
    const rows = new Map();
    for (let offset = 0; offset < limit; offset += 500) {
        const { data, error } = await db.from('song_plays')
            .select(legacy ? fields : fields + ',play_kind,emitted_ms')
            .eq('guild_id', guildId).order('played_at', { ascending: false }).order('id', { ascending: false })
            .range(offset, offset + 499).abortSignal(signal);
        if (!legacy && ['PGRST204', '42703'].includes(error?.code)) return fetchRows(guildId, db, true, signal);
        if (error) throw error;
        for (const row of data) rows.set(row.id, row);
        if (data.length < 500) break;
    }
    return rows;
}

async function load(guildId, db, store) {
    await store.initialize();
    const cloud = db && await fetchRows(guildId, db).catch(() => null);
    const local = store.get(guildId) || [];
    if (!cloud) return { rows: local, source: 'local', truncated: true };
    const truncated = cloud.size >= limit;
    for (const row of local) {
        if (!row.id) continue;
        if (!cloud.has(row.id) || row.emitted_ms != null) cloud.set(row.id, row);
    }
    return { rows: [...cloud.values()], source: 'history', truncated };
}

function readHistory(guildId) {
    const hit = cache.get(guildId);
    if (hit?.until > Date.now()) return hit.result;
    cache.delete(guildId);
    if (cache.size >= 8) cache.delete(cache.keys().next().value);
    const result = load(guildId, supabase, historyStore);
    cache.set(guildId, { result, until: Date.now() + 30000 });
    return result;
}

module.exports = { readHistory, load };
