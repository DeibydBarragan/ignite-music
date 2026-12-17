'use strict';

// Optional cross-repository check. The normal test suite needs only this repo.
// node --experimental-strip-types scripts/check-discovery-panel.js
const assert = require('node:assert/strict');
const data = require('../test/fixtures/api-contract/discovery-pages.json');

async function verify() {
    const panel = await import('../../ignite-frontend/lib/schemas/music.ts');
    const playlist = data.playlists.results[0];
    const examples = {
        videoPageSchema: [data.first, data.continuation, data.end],
        playlistPageSchema: [data.playlists, data.end],
        artistPageSchema: [data.artists],
        artistProfileSchema: [data.profile, { ...data.profile, presenting: null }, { ...data.profile, presenting: playlist }],
        presentingSchema: [playlist, null],
        artistSongsSchema: [data.songs],
        artistAlbumsSchema: [data.albums],
        albumPageSchema: [data.album],
    };
    let count = 0;
    for (const [name, bodies] of Object.entries(examples)) {
        for (const body of bodies) {
            const parsed = panel[name].parse(body);
            if (body && 'nextCursor' in body) assert.equal(parsed.nextCursor, body.nextCursor);
            count++;
        }
    }
    assert.equal(panel.videoPageSchema.safeParse(data.expired).success, false);
    assert.equal(panel.playlistPageSchema.safeParse(data.first).success, false);
    assert.equal(panel.albumPageSchema.parse(data.album).results[1].song, null);
    process.stdout.write(`OK: ${count} discovery examples accepted by the dashboard.\n`);
}

verify().catch(error => {
    process.stderr.write(String(error) + '\n');
    process.exitCode = 1;
});
