'use strict';

const { command, queueAction } = require('./_shared');
const actions = require('../music/actions');
const log = require('../core/logger').createLogger('music');

module.exports = {
    category: 'playback',
    data: command('autoplay', 'Turn autoplay of related songs on or off'),

    execute(interaction, ctx) {
        return queueAction(interaction, ctx, async (queue, t, manager) => {
            const result = actions.toggleAutoplay(queue, t);
            if (queue.autoplay) manager.prefetchAutoplay?.(queue);
            await manager.sessions.save(queue).catch((error) => {
                log.warn(`Could not persist autoplay state for ${queue.id}: ${error.message}`);
            });
            return result;
        });
    },
};
