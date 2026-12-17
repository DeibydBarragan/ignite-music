'use strict';

const { z } = require('zod');

// Contracts for opt-in discovery. Register with each route only when its
// provider can actually honour the cursor. Keep legacy search permissive.
const artistId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const albumId = z.string().regex(/^MPRE[A-Za-z0-9_-]{4,124}$/);
const q = z.string().trim().min(2).max(100).refine(value => !/^https?:\/\//i.test(value));
const page = z.strictObject({
    limit: z.union([z.string().regex(/^\d+(?:\.0+)?$/), z.number()])
        .pipe(z.coerce.number().int().min(1).max(15)).default(12),
    cursor: z.string().regex(/^[A-Za-z0-9_-]{22,64}$/).optional(),
});
const artists = page.extend({ q });
const playlists = artists.extend({ paged: z.literal('1') });
const search = playlists.extend({ type: z.enum(['video', 'playlist']).default('video') });
const albums = page.extend({ kind: z.enum(['album', 'single_ep']).default('album') });

module.exports = {
    params: {
        artist: z.strictObject({ artistId }),
        album: z.strictObject({ albumId }),
    },
    query: { page, search, playlists, artists, albums, empty: z.strictObject({}) },
};
