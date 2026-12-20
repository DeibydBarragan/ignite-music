'use strict';

const { z } = require('zod');
const { supabase } = require('../../core/supabase');
const { TTLCache } = require('../../core/cache');
const { getRelatedMixDirect } = require('../../music/innertube');
const { sendProblem, FALLBACK_COVER } = require('../contracts');
const { SNOWFLAKE } = require('../middleware/auth');

const cache = new TTLCache({ ttlMs: 600_000, maxSize: 150 });
const tokenSchema = z.string().uuid();
const track = z.object({
    id: z.string().min(1), title: z.string().min(1), artist: z.string().min(1),
    albumArt: z.string().regex(/^https:\/\/(?:[\w-]+\.)*(?:ytimg\.com|scdn\.co|googleusercontent\.com|ggpht\.com)\//i).catch(FALLBACK_COVER),
    duration: z.number().nonnegative(), source: z.enum(['youtube', 'spotify']),
    url: z.string().regex(/^https:\/\/(?:(?:(?:music|www|m)\.)?youtube\.com\/(?:watch\?|shorts\/|live\/)|youtu\.be\/|open\.spotify\.com\/(?:intl-\w+\/)?track\/)/i),
    category: z.literal('hits').catch('hits'),
});
const projection = z.object({
    name: z.string().trim().min(1).max(100),
    description: z.string().max(500).default(''),
    tracks: z.array(track),
});

async function members(music, { guildId, ids }) {
    const guild = music.client.guilds.cache.get(guildId);
    if (!guild) return false;
    const found = await Promise.all([...new Set(ids)].map(async (user) => {
        const member = await guild.members.fetch({ user, force: true }).catch(() => null);
        return member?.id === user && !member.pending && !member.user.bot;
    }));
    return found.every(Boolean);
}

// Consultar siempre la fila actual. Ni el enlace ni la pertenencia se almacenan en caché.
async function sharedPlaylist(db, proxy, token, viewer) {
    if (!tokenSchema.safeParse(token).success || !SNOWFLAKE.test(viewer)) return null;
    const { data, error } = await db.from('favorite_playlists').select('owner_id,item_key,payload')
        .eq('payload->value->share->>token', token).limit(2);
    if (error) throw error;
    if (data?.length !== 1) return null;
    const { owner_id: ownerId, item_key: key, payload } = data[0];
    const list = payload?.value;
    if (payload?.kind !== 'playlist' || !list?.url?.startsWith('ignite:') || key !== 'playlist:' + list.url) return null;
    const share = list.share;
    if (share?.token !== token) return null;
    if (share.mode === 'server') {
        const guildId = share.guild;
        if (typeof guildId !== 'string' || !SNOWFLAKE.test(guildId)) return null;
        const result = await db.auth.admin.getUserById(ownerId);
        const author = result.data?.user?.identities?.find(i => i.provider === 'discord')?.id;
        if (result.error || !author || !SNOWFLAKE.test(author)) return null;
        const check = await proxy.run(guildId, 'playlist.members', { guildId, ids: [author, viewer] });
        if (!check.ok || check.data !== true) return null;
    } else if (share.mode !== 'link') return null;
    const parsed = projection.safeParse(list);
    return parsed.success ? parsed.data : null;
}

function register(router, { proxy }) {
    router.post('/playlists/shared', async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        // Solo el BFF dedicado emite este encabezado tras validar la sesión de Discord.
        if (req.get('X-Ignite-Verified-Discord') !== req.discordUserId) {
            return sendProblem(res, 403, 'FORBIDDEN', 'Verified Discord identity required.');
        }
        if (!tokenSchema.safeParse(req.body?.token).success) {
            return sendProblem(res, 400, 'INVALID_TOKEN', 'Invalid playlist link.');
        }
        try {
            const list = await sharedPlaylist(supabase, proxy, req.body.token, req.discordUserId);
            if (!list) return sendProblem(res, 404, 'NOT_FOUND', 'Playlist unavailable.');
            return res.json(list);
        } catch {
            return sendProblem(res, 503, 'UNAVAILABLE', 'Playlist storage unavailable.');
        }
    });

    router.get('/playlists/mix/:videoId', async (req, res) => {
        const { videoId } = req.params;
        if (!/^[\w-]{11}$/.test(videoId)) return sendProblem(res, 400, 'INVALID_VIDEO', 'Invalid video id.');
        try {
            const tracks = await cache.wrap(videoId, () => getRelatedMixDirect(videoId, 50));
            return res.json({ tracks });
        } catch {
            return sendProblem(res, 502, 'MIX_UNAVAILABLE', 'Mix unavailable.');
        }
    });
}

module.exports = { register, members, sharedPlaylist };
