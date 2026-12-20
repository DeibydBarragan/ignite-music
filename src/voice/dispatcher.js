'use strict';

const log = require('../core/logger').createLogger('voice-dispatcher');
const { applyControl, setAutoplay } = require('../music/actions');
const { songAnswer, sessionAnswer } = require('./song-info');
const { enqueueSession } = require('./session');
const { perform } = require('../music/social');
const { matchVoiceCommand } = require('./matcher');
const { sendTtsFeedback, resolveFeedbackMessage } = require('./tts-feedback');
const { voiceSettingsStore } = require('./settings-store');
const { resolveRequester, requesterName } = require('../core/user');

async function dispatchVoiceCommand(manager, payload, options = {}) {
    const { guildId, userId, text, channelId } = payload;
    const settings = options.settings || await voiceSettingsStore.getGuildSettings(guildId);
    const ttsVoice = settings?.tts_voice || settings?.tts_templates?._voice || 'es-MX-DaliaNeural';
    const ttsRate = settings?.tts_rate || settings?.tts_templates?._rate || 1.0;
    const ttsPitch = settings?.tts_pitch || settings?.tts_templates?._pitch || 1.0;

    if (settings && settings.enabled === false) {
        log.debug({ guildId }, 'Voice commands are disabled for this guild');
        return { executed: false, reason: 'voice_disabled_for_guild' };
    }

    // 1. Match voice input
    const match = matchVoiceCommand(text, {
        wakeWord: settings?.wake_word,
        customBindings: settings?.bindings,
    });

    if (!match.matched) {
        log.debug({ guildId, userId, reason: match.reason }, 'Voice input did not match any command');
        return { executed: false, reason: match.reason };
    }

    const { commandId, query, missingQuery } = match;

    if (missingQuery) {
        const queue = manager.getQueue(guildId);
        const t = manager.translator(guildId);
        // If play/reproduce was invoked without arguments while paused, seamlessly resume
        if (commandId === 'play' && queue && (queue.paused || !queue.playing)) {
            payload.onExecute?.();
            const result = await perform(manager, queue, userId, 'resume', () => applyControl(queue, t, 'resume', null, manager));
            const voiceChannelId = channelId || queue.voiceChannel?.id;
            if (voiceChannelId) {
                sendTtsFeedback({
                    guildId,
                    channelId: voiceChannelId,
                    userId,
                    commandId: 'resume',
                    params: {},
                }, {
                    enabled: commandId === 'hola_que_hace' ? true : settings?.tts_feedback_enabled,
                    templates: settings?.tts_templates,
                    voice: ttsVoice,
                    rate: ttsRate,
                    pitch: ttsPitch,
                }).catch(() => undefined);
            }
            return { executed: result.ok, commandId: 'resume', result };
        }
        log.info({ guildId, userId, commandId }, 'Voice command missing required parameter');
        return { executed: false, reason: 'missing_argument', commandId };
    }

    log.info({ guildId, userId, commandId }, 'Executing voice command');

    // 2. Resolve Discord guild and member
    const guild = manager.client.guilds.cache.get(guildId)
        || await manager.client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
        return { executed: false, reason: 'guild_not_found' };
    }

    const queue = manager.getQueue(guildId);
    const t = manager.translator(guildId);

    const member = guild.members.cache.get(userId)
        || await guild.members.fetch(userId).catch(() => null);
    const voiceChannel = member?.voice?.channel
        || queue?.voiceChannel
        || (channelId ? guild.channels.cache.get(channelId) : null);

    let executionResult = null;
    let feedbackParams = { query };

    try {
        payload.onExecute?.();
        switch (commandId) {
            case 'track':
            case 'artist':
            case 'remaining': {
                const answer = songAnswer(commandId, queue, settings);
                feedbackParams = { answer };
                executionResult = { ok: true, answer };
                break;
            }
            case 'radio':
            case 'similar':
            case 'dj': {
                const result = await enqueueSession(manager, { guildId, channelId, member, commandId, query, isActive: payload.isActive });
                feedbackParams = { answer: sessionAnswer(result, settings), ...result };
                executionResult = { ok: true, ...result };
                break;
            }
            case 'play':
            case 'play_next':
            case 'enqueue': {
                if (!voiceChannel) {
                    return { executed: false, reason: 'user_not_in_voice' };
                }
                const voiceChannelId = voiceChannel?.id || channelId;
                if (voiceChannelId) {
                    sendTtsFeedback({
                        guildId,
                        channelId: voiceChannelId,
                        userId,
                        commandId,
                        params: { query },
                    }, {
                        enabled: settings?.tts_feedback_enabled,
                        templates: settings?.tts_templates,
                    voice: ttsVoice,
                    rate: ttsRate,
                    pitch: ttsPitch,
                }).catch(() => undefined);
                }
                const textChannel = queue?.textChannel || null;
                executionResult = await manager.play({
                    voiceChannel,
                    textChannel,
                    member,
                    query,
                    skip: commandId === 'play',
                    position: commandId === 'play_next' ? 1 : 0,
                });
                break;
            }

            case 'pause':
            case 'resume':
            case 'skip':
            case 'previous':
            case 'stop':
            case 'shuffle':
            case 'volume': {
                if (!queue) {
                    return { executed: false, reason: 'no_active_queue' };
                }
                const value = commandId === 'volume' ? Number.parseInt(query, 10) : undefined;
                executionResult = await perform(manager, queue, userId, commandId,
                    () => applyControl(queue, t, commandId, value, manager), { value });
                if (executionResult.pendingVote || !executionResult.ok) {
                    return { executed: executionResult.ok, commandId, result: executionResult };
                }
                if (commandId !== 'stop') manager.changed?.(queue);
                break;
            }

            case 'autoplay_on':
            case 'autoplay_off': {
                if (!queue) {
                    return { executed: false, reason: 'no_active_queue' };
                }
                executionResult = await perform(manager, queue, userId, 'autoplay',
                    () => setAutoplay(queue, t, commandId === 'autoplay_on'));
                if (typeof manager.refreshPanel === 'function') manager.refreshPanel(guildId);
                break;
            }

            case 'queue': {
                if (!queue) {
                    return { executed: false, reason: 'no_active_queue' };
                }
                executionResult = { ok: true, count: queue.songs.length };
                break;
            }

            case 'requester': {
                const song = queue?.songs?.[0];
                const user = resolveRequester(song);
                let name = user?.bot ? null : song?.member?.user?.bot
                    ? user?.globalName || user?.username || null
                    : requesterName(song, user);
                if (!name && song?.metadata?.requesterId) {
                    const requestedBy = await guild.members.fetch(song.metadata.requesterId).catch(() => null);
                    name = requestedBy?.displayName || requestedBy?.user?.globalName || requestedBy?.user?.username || null;
                }
                name = typeof name === 'string' ? name.replace(/[\r\n\t]/g, ' ').trim().slice(0, 80) : null;
                const answer = !song ? 'No hay ninguna canción sonando.'
                    : name ? `La puso ${name}.`
                        : song.metadata?.autoplay || user?.bot ? 'La eligió la reproducción automática.'
                            : 'No sé quién puso esta canción.';
                feedbackParams = { query, requester: name || '', answer };
                executionResult = { ok: true, requester: name, answer };
                break;
            }

            case 'hola_que_hace': {
                executionResult = { ok: true, message: 'Hola que hace' };
                break;
            }

            default:
                return { executed: false, reason: 'unsupported_command', commandId };
        }

        // 3. Trigger auditory TTS confirmation via ignite-sound (for non-play commands)
        let ttsMessage = null;
        if (commandId !== 'play' && commandId !== 'enqueue' && commandId !== 'play_next') {
            ttsMessage = resolveFeedbackMessage(commandId, feedbackParams, settings?.tts_templates);
            const voiceChannelId = voiceChannel?.id || channelId;
            if (voiceChannelId) {
                sendTtsFeedback({
                    guildId,
                    channelId: voiceChannelId,
                    userId,
                    commandId,
                    params: feedbackParams,
                }, {
                    enabled: ['hola_que_hace', 'requester', 'track', 'artist', 'remaining'].includes(commandId) ? true : settings?.tts_feedback_enabled,
                    templates: settings?.tts_templates,
                    voice: ttsVoice,
                    rate: ttsRate,
                    pitch: ttsPitch,
                }).catch(() => undefined);
            }
        } else {
            ttsMessage = resolveFeedbackMessage(commandId, { title: query, query }, settings?.tts_templates);
        }

        return {
            executed: true,
            commandId,
            query,
            result: executionResult,
            ttsMessage,
        };
    } catch (err) {
        log.error({ err, guildId, commandId }, 'Failed to execute matched voice command');
        return { executed: false, reason: 'execution_error', error: err.message };
    }
}

module.exports = {
    dispatchVoiceCommand,
};
