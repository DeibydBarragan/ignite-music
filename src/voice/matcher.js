'use strict';

/**
 * Voice Command Matcher:
 * Cleans and normalizes transcriptions, validates the wake word (including aliases,
 * conversational fillers, and words spoken before the wake word), and matches trigger
 * phrases to target command identifiers.
 */

const config = require('../config');

const { WAKE_WORD_PHONETIC_VARIANTS, normalizeText, parseWakeWords, findWakeWordMatch, findWakeWordOccurrences } = require('./wake-words');
const { DEFAULT_COMMAND_BINDINGS, COMMANDS_WITH_ARGUMENTS } = require('./bindings');
const { buildPhraseList, matchCommandInRest } = require('./phrases');

/**
 * Parses and matches a transcribed text against wake word and voice commands.
 *
 * @param {string} rawText - Transcribed raw text from Groq.
 * @param {object} [options]
 * @param {string|string[]} [options.wakeWord] - Target wake word or comma-separated list of words.
 * @param {object} [options.customBindings] - Optional guild custom phrase bindings.
 * @returns {{
 *   matched: boolean,
 *   reason?: string,
 *   wakeWord?: string,
 *   commandId?: string,
 *   phrase?: string,
 *   query?: string,
 *   missingQuery?: boolean,
 *   raw: string
 * }}
 */
function matchVoiceCommand(rawText, options = {}) {
    const text = normalizeText(rawText);
    // Only the guild's own wake words count. "bot" is no longer added automatically.
    const candidateWakeWords = parseWakeWords(options.wakeWord || config.voice.defaultWakeWord || 'ignite');

    if (!text) {
        return { matched: false, reason: 'empty_text', raw: rawText };
    }

    // 1. Locate all wake word occurrences in the text
    const occurrences = findWakeWordOccurrences(text, candidateWakeWords);

    // 2. Build ordered command phrases
    const phrases = buildPhraseList(options.customBindings);

    // If wake word was omitted, check if it's the direct friendly greeting command
    if (occurrences.length === 0) {
        if (/^(?:hola|ola)\s+(?:que|ke|q)\s+haces?(?:\s|$)/i.test(text) ||
            /^(?:hola|ola)\s+k\s+ase(?:\s|$)/i.test(text)) {
            return {
                matched: true,
                wakeWord: candidateWakeWords[0] || 'ignite',
                commandId: 'hola_que_hace',
                phrase: 'hola que hace',
                query: '',
                missingQuery: false,
                raw: rawText,
            };
        }

        return {
            matched: false,
            reason: 'wake_word_missing',
            wakeWord: candidateWakeWords[0],
            raw: rawText,
        };
    }

    // 3. Check each occurrence to find one that contains a valid command
    for (const occurrence of occurrences) {
        if ((occurrence.prefix.endsWith('hola') || occurrence.prefix.endsWith('ola')) &&
            /^(?:que\s+haces?|ke\s+haces?|k\s+ase|q\s+haces?)(?:\s|$)/i.test(occurrence.rest)) {
            return {
                matched: true,
                wakeWord: occurrence.wakeWord,
                commandId: 'hola_que_hace',
                phrase: 'hola que hace',
                query: '',
                missingQuery: false,
                raw: rawText,
            };
        }
        const found = matchCommandInRest(occurrence.rest, phrases);
        if (found) {
            return {
                matched: true,
                wakeWord: occurrence.wakeWord,
                commandId: found.commandId,
                phrase: found.phrase,
                query: found.query,
                missingQuery: found.missingQuery,
                filler: found.filler,
                raw: rawText,
            };
        }
    }

    // If no command matched in any occurrence, pick the most relevant wake word
    const last = occurrences[occurrences.length - 1];
    if (!last.rest) {
        return { matched: false, reason: 'only_wake_word', wakeWord: last.wakeWord, raw: rawText };
    }

    return {
        matched: false,
        reason: 'command_not_found',
        wakeWord: last.wakeWord,
        rest: last.rest,
        raw: rawText,
    };
}

module.exports = {
    DEFAULT_COMMAND_BINDINGS,
    COMMANDS_WITH_ARGUMENTS,
    WAKE_WORD_PHONETIC_VARIANTS,
    normalizeText,
    parseWakeWords,
    findWakeWordMatch,
    findWakeWordOccurrences,
    buildPhraseList,
    matchVoiceCommand,
};
