'use strict';

const { z } = require('zod');
const { SNOWFLAKE } = require('../middleware/auth');
const { validateBody, validateQuery, snowflakeParams } = require('../middleware/validate');
const { sendOpResult, sendProblem, ApiError } = require('../contracts');
const { summarize } = require('../../music/statistics');
const { readHistory } = require('../../music/statistics-source');
const tracker = require('../../music/play-history');

const query = z.object({
    scope: z.enum(['guild', 'requests', 'presence']),
    period: z.string().regex(/^(?:all|20\d\d(?:-(?:0[1-9]|1[0-2]))?)$/),
    tz: z.string().min(1).max(64).refine(timeZone => {
        try {
            new Intl.DateTimeFormat('en', { timeZone });
            return true;
        } catch { return false; }
    }),
}).strict();

async function statistics(music, { guildId, userId, enabled, scope, period, tz }) {
    const guild = music.client.guilds.cache.get(guildId);
    const member = await guild?.members.fetch({ user: userId, force: true }).catch(() => null);
    if (!member || member.user.bot) throw new ApiError(403, 'MEMBER_REQUIRED', 'Forbidden');
    const listening = music.listening;
    if (typeof enabled === 'boolean') {
        return listening.configure(guildId, userId, enabled, () => tracker.presence(music.getQueue(guildId)));
    }
    const personal = listening.read(guildId, userId);
    const { rows, source, truncated } = scope === 'presence'
        ? { rows: personal?.rows || [], source: 'private', truncated: !!personal?.truncated }
        : await readHistory(guildId);
    return { enabled: !!personal, source, truncated, ...summarize(rows, { scope, period, tz, userId }) };
}

function register(router, { proxy }) {
    const path = '/guilds/:guildId/stats';
    const handle = async (req, res) => {
        const { guildId } = req.params;
        const userId = req.headers['x-ignite-verified-discord'];
        res.set('Cache-Control', 'private, no-store');
        if (typeof userId !== 'string' || !SNOWFLAKE.test(userId) || (req.method === 'PUT' && req.discordUserId !== userId)) {
            return sendProblem(res, 403, 'IDENTITY_REQUIRED', 'Verified Discord identity required.');
        }
        const options = req.method === 'PUT' ? req.validated.body : req.validated.query;
        return sendOpResult(res, await proxy.run(guildId, 'stats', { guildId, userId, ...options }));
    };
    router.get(path, snowflakeParams(), validateQuery(query), handle);
    router.put(path, snowflakeParams(), validateBody(z.object({ enabled: z.boolean() }).strict()), handle);
}

module.exports = { register, statistics };
