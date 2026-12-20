'use strict';

const { personalPlaylist } = require('./personal-playlist');
const { supabase } = require('../core/supabase');
const { score } = require('../music/smart-autoplay');
const { normalizeText } = require('./wake-words');

function parsePlan(commandId, query) {
    if (commandId === 'similar') return { source: 'current' };
    const text = normalizeText(query).replace(/ (por favor|porfa)$/, '');
    if (!text || text.length > 220) return null;
    if (commandId === 'radio') {
        if (/^mis favorit[oa]s$/.test(text)) return { source: 'favorites' };
        const playlist = /^mi (?:playlist|lista)(?: de)? (.+)$/.exec(text);
        if (playlist) return { source: 'playlist', name: playlist[1] };
        if (/^(mi|mis) /.test(text)) return null;
        return { source: 'artist', name: text };
    }
    const duration = /^(una?|media|dos|\d+) (horas?|minutos?) de (.+)$/.exec(text);
    if (!duration) return null;
    const units = ({ una: 1, un: 1, media: 0.5, dos: 2 })[duration[1]] ?? Number(duration[1]);
    const minutes = units * (duration[2].startsWith('hora') ? 60 : 1);
    if (minutes < 10 || minutes > 120) return null;
    const clauses = duration[3].split(/ (?:y )?(?=(?:empieza|comienza|evita|sin repetir|termina|acaba) )/);
    const plan = { source: 'dj', name: clauses.shift(), seconds: minutes * 60 };
    for (const clause of clauses) {
        const start = /^(?:empieza|comienza) con (.+)$/.exec(clause);
        if (start) plan.start = start[1];
        else if (/^(?:evita|sin) repetir (?:las )?(?:canciones|temas) de ayer$/.test(clause)) plan.yesterday = true;
        else if (/^(?:termina|acaba) con (?:algo |musica )?(?:mas )?(?:tranquil[oa]|suave)$/.test(clause)) plan.calm = true;
        else return null;
    }
    return plan;
}

const videoId = row => row?.song_id || row?.id;
const validId = id => typeof id === 'string' && /^[\w-]{11}$/.test(id);

async function library(plan, userId, db = supabase) {
    if (!db || !userId) return [];
    const playlist = plan.source === 'playlist';
    const { data, error } = await db.from(playlist ? 'user_playlists' : 'user_favorites')
        .select(playlist ? 'name,tracks' : 'song_id,source')
        .eq('user_id', String(userId)).order('created_at', { ascending: false }).limit(100);
    if (error || !data) return [];
    const matches = playlist ? data.filter(row => normalizeText(row.name) === plan.name) : [];
    if (playlist) {
        const personal = await personalPlaylist(db, String(userId), plan.name);
        if (personal) matches.push(personal);
    }
    const rows = playlist ? (matches.length === 1 ? matches[0].tracks : []) : data;
    if (!Array.isArray(rows)) return [];
    return [...new Set(rows.filter(row => !row?.source || row.source === 'youtube').map(videoId).filter(validId))];
}

function eligible(song) {
    return validId(song?.id) && song.name && !/^\[(private|deleted) video\]$/i.test(song.name)
        && !song.isLive && !song.ageRestricted && song.available !== false
        && Number.isFinite(song.duration) && song.duration >= 60 && song.duration <= 720;
}

function ranker(plan, queue, rows, favorites, now = Date.now()) {
    const blocked = new Set((queue?.songs || []).flatMap(song => [song.id, song.stream?.song?.id]));
    const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
    if (plan.yesterday) {
        for (const row of rows) if (row.played_at?.slice(0, 10) === yesterday) blocked.add(row.song_id);
    }
    const weight = song => Object.values(score(song, queue?.songs[0] || {}, rows, {
        favorites: favorites.includes(song.id) ? 1 : 0,
    })).reduce((sum, value) => sum + value, 0);
    return items => items.filter(song => eligible(song) && !blocked.has(song.id))
        .map(song => ({ song, value: weight(song) }))
        .sort((a, b) => b.value - a.value).map(entry => entry.song);
}

module.exports = { parsePlan, library, eligible, ranker, validId };
