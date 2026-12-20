'use strict';

const { z } = require('zod');
const { SNOWFLAKE } = require('../middleware/auth');
const { validateBody, snowflakeParams } = require('../middleware/validate');
const { sendOpResult, sendProblem } = require('../contracts');

const policy = z.object({
    enabled: z.boolean(), percent: z.number().int().min(1).max(100), minimum: z.number().int().min(1).max(100),
    adminSkip: z.boolean(), requesterSkip: z.boolean(), adminBalance: z.boolean(),
}).strict();

function register(router, { proxy }) {
    const admin = async (req, res) => {
        const { guildId } = req.params;
        const userId = req.headers['x-ignite-verified-discord'];
        if (typeof userId !== 'string' || !SNOWFLAKE.test(userId) || (req.method === 'PUT' && req.discordUserId !== userId)) {
            return sendProblem(res, 403, 'IDENTITY_REQUIRED', 'Verified Discord identity required.');
        }
        res.set('Cache-Control', 'private, no-store');
        const settings = req.method === 'PUT' ? req.validated.body : undefined;
        return sendOpResult(res, await proxy.run(guildId, 'social.admin', { guildId, userId, settings }));
    };
    router.get('/guilds/:guildId/admin', snowflakeParams(), admin);
    router.put('/guilds/:guildId/admin', snowflakeParams(), validateBody(policy), admin);
    router.post('/guilds/:guildId/queue/balance', snowflakeParams(),
        validateBody(z.object({ undo: z.boolean() }).strict()), async (req, res) => {
            const { guildId } = req.params;
            const { undo } = req.validated.body;
            return sendOpResult(res, await proxy.run(guildId, 'social.balance', { guildId, userId: req.discordUserId, undo }));
        });
}

module.exports = { register, policy };
