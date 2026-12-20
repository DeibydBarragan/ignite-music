'use strict';

const { isExcludedPlay } = require('./history');

const genres = [
    ['Reggaeton', /\bregga?eton\b/], ['Hip hop', /\b(?:hip[ -]?hop|rap)\b/],
    ['K-pop', /\bk[ -]?pop\b/], ['Pop', /\bpop\b/], ['Rock', /\brock\b/],
    ['Metal', /\bmetal\b/], ['EDM', /\b(?:edm|techno|house|dubstep|trance|electronica)\b/],
    ['Jazz', /\bjazz\b/], ['Salsa', /\bsalsa\b/], ['Bachata', /\bbachata\b/],
    ['Trap', /\btrap\b/], ['Reggae', /\breggae\b/], ['Cumbia', /\bcumbia\b/],
    ['Vallenato', /\bvallenato\b/], ['Merengue', /\bmerengue\b/], ['Lo-fi', /\blo[ -]?fi\b/],
];

function genreHint(title) {
    const text = title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return genres.find(([, pattern]) => pattern.test(text))?.[0];
}

function previousPeriod(period) {
    if (period === 'all') return null;
    const [year, month] = period.split('-').map(Number);
    if (!month) return String(year - 1);
    return new Date(Date.UTC(year, month - 2)).toISOString().slice(0, 7);
}

function count(map, key, name, image = null) {
    if (!map.has(key)) map.set(key, { name, image, plays: 0 });
    map.get(key).plays++;
}

function top(map, limit = 5) {
    return [...map.values()].sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name)).slice(0, limit);
}

function metrics() {
    return { plays: 0, measured: 0, ms: 0, legacy: 0, artists: new Map(), tracks: new Map() };
}

function totals({ plays, measured, ms, legacy, artists, tracks }) {
    return { plays, measured, ms, legacy, artists: artists.size, tracks: tracks.size };
}

function records(days) {
    let busiest = null;
    let previous = 0, run = 0, streak = 0;
    for (const [date, plays] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
        const time = Date.parse(date);
        run = time - previous === 86400000 ? run + 1 : 1;
        previous = time;
        streak = Math.max(streak, run);
        if (!busiest || plays > busiest.plays) busiest = { date, plays };
    }
    return { busiest, streak };
}

function summarize(rows, { scope, period, tz, userId }) {
    const previous = previousPeriod(period);
    const clock = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    });
    const current = metrics(), before = metrics();
    const users = new Map(), hints = new Map(), days = new Map(), trend = new Map();
    const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
    const hours = Array(24).fill(0);
    let classified = 0;
    for (const row of rows) {
        const request = row.user_id && (row.play_kind == null || row.play_kind === 'request');
        if (scope === 'requests' && (!request || row.user_id !== userId)) continue;
        const date = new Date(row.played_at);
        if (!row.played_at || !Number.isFinite(+date) || isExcludedPlay(row)) continue;
        const { year, month, day, hour } = Object.fromEntries(clock.formatToParts(date).map(p => [p.type, p.value]));
        const key = [year, month, day].join('-');
        const bucket = period === 'all' || key.startsWith(period) ? current : previous && key.startsWith(previous) ? before : null;
        if (!bucket) continue;
        bucket.plays++;
        if (scope !== 'presence' && row.play_kind == null) bucket.legacy++;
        if (Number.isFinite(row.emitted_ms) && row.emitted_ms >= 0) {
            bucket.ms += row.emitted_ms;
            bucket.measured++;
        }
        const title = row.title?.trim() || '—';
        const artist = row.artist?.trim();
        const named = artist && !/^(unknown|desconocido)$/i.test(artist);
        const artistId = artist?.toLowerCase();
        if (named) count(bucket.artists, artistId, artist);
        count(bucket.tracks, row.song_id || artistId + title, title, row.album_art);
        if (bucket !== current) continue;
        if (scope === 'guild' && request) count(users, row.user_id, row.username || '—');
        const hint = genreHint(title);
        if (hint) {
            classified++;
            count(hints, hint, hint);
        }
        heat[(new Date(key).getUTCDay() + 6) % 7][Number(hour)]++;
        hours[Number(hour)]++;
        days.set(key, (days.get(key) || 0) + 1);
        const step = key.slice(0, period.length === 7 ? 10 : 7);
        if (!trend.has(step)) trend.set(step, { plays: 0, artists: new Map() });
        const item = trend.get(step);
        item.plays++;
        if (named) count(item.artists, artistId, artist);
    }
    const timeline = [...trend].sort(([a], [b]) => a.localeCompare(b))
        .map(([date, item]) => ({ date, plays: item.plays, artist: top(item.artists, 1)[0]?.name ?? null }));
    return {
        totals: totals(current), previous: previous ? { period: previous, ...totals(before) } : null,
        tracks: top(current.tracks), artists: top(current.artists), users: top(users), genres: top(hints, genres.length),
        classified, heat, hours, peak: current.plays ? hours.indexOf(Math.max(...hours)) : null,
        timeline, records: records(days),
    };
}

module.exports = { summarize, previousPeriod };
