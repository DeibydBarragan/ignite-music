'use strict';

const { text, column, credits, image } = require('./ytmusic-items');
const { header, list } = require('./ytmusic-pages');
const { searchBatch } = require('./innertube-search');

const prefixes = ['Presenting', 'Presentando a', 'Presentamos a'];
const normalize = value => value.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');

function matches(title, name) {
    return prefixes.some(prefix => normalize(title) === normalize(prefix + ' ' + name));
}

function isCredited(items, artistId) {
    let verified = 0;
    let count = 0;
    for (const item of items) {
        const row = item.musicResponsiveListItemRenderer;
        if (!row) continue;
        const artists = credits(column(row, 1));
        if (!artists.length) continue;
        count++;
        if (artists.some(artist => artist.artistId === artistId)) verified++;
        if (count === 5) break;
    }
    return count === 5 ? verified >= 4 : count >= 3 && verified === count;
}

function verify(data, candidate, artist) {
    const h = header(data);
    if (!h) throw new Error('Missing playlist details');
    const title = text(h.title);
    const owner = h.facepile?.avatarStackViewModel?.text?.content || text(h.straplineTextOne);
    if (owner !== 'YouTube Music' || !matches(title, artist.name)) return null;
    const { items } = list(data, 'songs');
    if (!isCredited(items, artist.artistId)) return null;
    const count = text(h.secondSubtitle).match(/^\d+/);
    return {
        id: candidate.id, title, uploader: owner, thumbnail: image(h) || candidate.thumbnail,
        trackCount: count ? Number(count[0]) : candidate.trackCount || 0,
    };
}

async function resolvePresenting({ profile, candidates }, browse, search = searchBatch) {
    const { artist } = profile;
    const checked = new Set();
    async function choose(rows) {
        const unique = new Map();
        for (const row of rows) {
            if (checked.has(row.id) || !/^RDCL[\w-]{4,120}$/.test(row.id) || !matches(row.title, artist.name)) continue;
            unique.set(row.id, row);
        }
        // Avoid an unbounded fan-out if the provider returns ambiguous results.
        if (unique.size > 3) return { ambiguous: true };
        const inspected = await Promise.all([...unique.values()].map(async row => {
            checked.add(row.id);
            const data = await browse({ browseId: 'VL' + row.id });
            return verify(data, row, artist);
        }));
        const valid = inspected.filter(Boolean);
        return { ambiguous: valid.length > 1, match: valid[0] };
    }

    const direct = await choose(candidates);
    if (direct.ambiguous) return null;
    if (direct.match) return direct.match;
    const pages = await Promise.all(prefixes.map(prefix => search({
        type: 'playlist', q: prefix + ' ' + artist.name, timeoutMs: 2200,
    })));
    const publicLists = pages.flatMap(page => page.results).filter(row => row.uploader === 'YouTube Music');
    const found = await choose(publicLists);
    return found.ambiguous ? null : found.match || null;
}

module.exports = { resolvePresenting, isCredited };
