'use strict';

const { normalizeText } = require('./wake-words');

// A library owner is an Auth UUID, never the Discord ID or a field supplied by the editor.
// Project only references until Auth confirms the actual speaker owns this list.
async function personalPlaylist(db, speaker, name) {
    if (!db.auth?.admin || !name || !/^\d{17,20}$/.test(speaker)) return null;
    const pattern = name.replace(/./gu, char => {
        if (/[aeiou]/.test(char)) return '_';
        return /[a-zñ0-9]/.test(char) ? char : '%';
    });
    const { data, error } = await db.from('favorite_playlists')
        .select('owner_id,item_key,name:payload->value->>name')
        .like('item_key', 'playlist:ignite:%')
        .ilike('payload->value->>name', pattern).limit(21);
    if (error || !Array.isArray(data) || data.length > 20) throw Error('VOICE_LIBRARY_UNAVAILABLE');
    const owners = new Map();
    let match;
    for (const row of data) {
        if (normalizeText(row.name) !== name || !row.item_key?.startsWith('playlist:ignite:')) continue;
        if (!owners.has(row.owner_id)) {
            const auth = await db.auth.admin.getUserById(row.owner_id);
            if (auth.error) throw Error('VOICE_LIBRARY_UNAVAILABLE');
            const account = auth.data?.user;
            owners.set(row.owner_id, account?.id === row.owner_id && account.identities?.some(
                identity => identity.provider === 'discord' && identity.id === speaker
            ));
        }
        if (!owners.get(row.owner_id)) continue;
        if (match) throw Error('VOICE_AMBIGUOUS_PLAYLIST');
        match = row;
    }
    if (!match) return null;
    const result = await db.from('favorite_playlists').select('payload')
        .eq('owner_id', match.owner_id).eq('item_key', match.item_key).maybeSingle();
    const payload = result.data?.payload;
    const list = payload?.value;
    if (result.error || payload?.kind !== 'playlist' || normalizeText(list?.name) !== name
        || 'playlist:' + list?.url !== match.item_key || !Array.isArray(list?.tracks)) {
        throw Error('VOICE_LIBRARY_CHANGED');
    }
    return list;
}

module.exports = { personalPlaylist };
