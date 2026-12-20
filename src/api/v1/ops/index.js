'use strict';

/**
 * Registers every REST API operation on a MusicManager's apiOps registry.
 * Called once per shard (bot.js) right after the manager is created, so any
 * shard can serve operations for the guilds it owns.
 */

const playerOps = require('./player');
const queueOps = require('./queue');
const discoveryOps = require('./discovery');
const voiceOps = require('./voice');

function registerApiOps(music) {
    if (!music?.apiOps) throw new Error('registerApiOps requires a MusicManager with an apiOps registry');
    playerOps.register(music.apiOps);
    queueOps.register(music.apiOps);
    discoveryOps.register(music.apiOps);
    voiceOps.register(music.apiOps);
    music.apiOps.register('stats', require('../stats.routes').statistics);
    music.apiOps.register('social.admin', (m, { guildId, userId, settings }) => m.social.administration(guildId, userId, settings));
    music.apiOps.register('social.balance', (m, { guildId, userId, undo }) =>
        m.withPlayLock(guildId, async () => {
            const queue = m.getQueue(guildId);
            if (!queue) throw m.social.error(guildId, 'STALE', 409);
            const result = await m.social.balance(queue, userId, undo);
            if (result.changed) await m.social.record(guildId, userId, undo ? 'unbalance' : 'balance');
            return result;
        }));
    return music.apiOps;
}

module.exports = { registerApiOps };
