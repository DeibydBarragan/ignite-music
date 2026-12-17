'use strict';

/**
 * Discovery routes: search, suggestions, recommendations, top songs, guilds
 * and channel introspection. Search/suggestions run locally on the API shard;
 * guild-scoped operations go through the ShardProxy.
 */

const { query: pageParams, params } = require('../middleware/discovery-params');
const { ApiError, sendError, sendOpResult, sendProblem } = require('../contracts');
const { snowflakeParams, validateQuery, validateParams, schemas, inspectTarget } = require('../middleware/validate');

function register(router, { client, proxy }) {
    router.get('/guilds', async (req, res) => {
        const collect = (c) => c.guilds.cache.map((guild) => ({
            id: guild.id,
            name: guild.name,
            icon: guild.iconURL(),
            memberCount: guild.memberCount,
        }));
        // The API listens on shard 0 but must list every shard's guilds.
        const guilds = client.shard?.broadcastEval
            ? (await client.shard.broadcastEval(collect)).flat()
            : collect(client);
        res.json({ guilds });
    });

    router.get('/search/suggest', validateQuery(schemas.query.suggestions), async (req, res) => {
        const q = req.validated.query.q || '';
        try {
            const data = await client.music.apiOps.run('discovery.suggest', { q });
            return res.json(data);
        } catch {
            return res.json({ query: q, suggestions: [] });
        }
    });

    function searchRoute(playlists) {
        const legacy = validateQuery(schemas.query.search);
        const paged = validateQuery(playlists ? pageParams.playlists : pageParams.search);
        const validate = (req, res, next) => {
            const query = req.query;
            const optedIn = query.paged !== undefined || query.cursor !== undefined;
            return (optedIn ? paged : legacy)(req, res, next);
        };
        return [validate, async (req, res) => {
            const { q = '', limit = 6, type = 'video', paged, cursor } = req.validated.query;
            const kind = playlists ? 'playlist' : type;
            if (paged) {
                try {
                    const page = await client.music.apiOps.run('discovery.searchPage', { q, limit, type: kind, cursor });
                    return res.json(page);
                } catch (error) {
                    if (error instanceof ApiError) return sendError(res, error);
                    return sendProblem(res, 500, 'INTERNAL_ERROR', 'Search failed.');
                }
            }
            try {
                const op = kind === 'playlist' ? 'discovery.searchPlaylists' : 'discovery.search';
                return res.json(await client.music.apiOps.run(op, { q, limit }));
            } catch {
                return res.json({ query: q, results: [] });
            }
        }];
    }

    router.get('/search/playlists', ...searchRoute(true));
    router.get('/search', ...searchRoute(false));

    function catalog(action) {
        return async (req, res) => {
            try {
                const input = { action, ...req.validated.params, ...req.validated.query };
                return res.json(await client.music.apiOps.run('discovery.catalog', input));
            } catch (error) {
                if (error instanceof ApiError) return sendError(res, error);
                return sendProblem(res, 500, 'INTERNAL_ERROR', 'Catalog request failed.');
            }
        };
    }
    const artist = validateParams(params.artist);
    router.get('/search/artists', validateQuery(pageParams.artists), catalog('artists'));
    router.get('/artists/:artistId', artist, validateQuery(pageParams.empty), catalog('profile'));
    router.get('/artists/:artistId/presenting', artist, validateQuery(pageParams.empty), catalog('presenting'));
    router.get('/artists/:artistId/songs', artist, validateQuery(pageParams.page), catalog('songs'));
    router.get('/artists/:artistId/albums', artist, validateQuery(pageParams.albums), catalog('releases'));
    router.get('/albums/:albumId', validateParams(params.album), validateQuery(pageParams.page), catalog('album'));

    router.get('/guilds/:guildId/voice-status', snowflakeParams(), validateQuery(schemas.query.voiceStatus), async (req, res) => {
        const { guildId } = req.params;
        const { userId = null } = req.validated.query;
        const result = await proxy.run(guildId, 'guild.voiceStatus', { guildId, userId });
        return sendOpResult(res, result);
    });

    router.get('/guilds/:guildId/channels', snowflakeParams(), async (req, res) => {
        const { guildId } = req.params;
        const result = await proxy.run(guildId, 'guild.channels', { guildId });
        return sendOpResult(res, result);
    });

    router.get('/guilds/:guildId/recommendations', snowflakeParams(), async (req, res) => {
        const { guildId } = req.params;
        const force = req.query.force === 'true' || req.query.refresh === 'true';
        const result = await proxy.run(guildId, 'discovery.recommendations', { guildId, force });
        return sendOpResult(res, result);
    });

    router.get('/guilds/:guildId/top-songs', snowflakeParams(), validateQuery(schemas.query.topSongs), async (req, res) => {
        const { guildId } = req.params;
        const { timeframe = 'week', limit = 100 } = req.validated.query;
        const result = await proxy.run(guildId, 'discovery.topSongs', { guildId, timeframe, limit });
        return sendOpResult(res, result);
    });

    router.get('/guilds/:guildId/playlist/resolve', snowflakeParams(), validateQuery(schemas.query.resolvePlaylist), async (req, res) => {
        const { guildId } = req.params;
        const { url } = req.validated.query;

        const blocked = inspectTarget(url);
        if (blocked) return sendProblem(res, 400, blocked.code, blocked.detail);

        const result = await proxy.run(guildId, 'playlist.resolve', { guildId, url });
        return sendOpResult(res, result);
    });
}

module.exports = { register };
