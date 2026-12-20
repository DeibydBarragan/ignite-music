'use strict';

const { normalizeText } = require('./wake-words');
const { DEFAULT_COMMAND_BINDINGS, COMMANDS_WITH_ARGUMENTS } = require('./bindings');

/**
 * Cleans conversational connector words from the beginning of search queries.
 * @param {string} query
 * @returns {string}
 */
function cleanQuery(query) {
    if (!query || typeof query !== 'string') return '';
    let q = query.trim();
    q = q.replace(/^(?:la\s+cancion\s+(?:de\s+)?|el\s+tema\s+(?:de\s+)?|la\s+musica\s+(?:de\s+)?|a\s+|de\s+|por\s+)/i, '');
    return q.trim();
}

/**
 * Builds a flat list of phrase bindings sorted by phrase length descending,
 * ensuring longer phrases (e.g. "volumen al") match before shorter prefixes ("volumen").
 *
 * @param {object} [customBindings] - Optional custom guild phrase bindings.
 * @returns {Array<{ phrase: string, commandId: string }>}
 */
function buildPhraseList(customBindings = null) {
    const list = [];

    // Add default bindings
    for (const [commandId, phrases] of Object.entries(DEFAULT_COMMAND_BINDINGS)) {
        for (const phrase of phrases) {
            list.push({ phrase: normalizeText(phrase), commandId });
        }
    }

    // Add / override custom bindings
    if (customBindings && typeof customBindings === 'object') {
        if (Array.isArray(customBindings)) {
            for (const item of customBindings) {
                const commandId = item.commandId || item.command_id;
                if (item.phrase && commandId) {
                    list.push({ phrase: normalizeText(item.phrase), commandId });
                }
            }
        } else {
            for (const [cmd, phrases] of Object.entries(customBindings)) {
                if (Array.isArray(phrases)) {
                    for (const phrase of phrases) {
                        list.push({ phrase: normalizeText(phrase), commandId: cmd });
                    }
                } else if (typeof phrases === 'string') {
                    list.push({ phrase: normalizeText(phrases), commandId: cmd });
                }
            }
        }
    }

    // Sort descending by length
    return list.sort((a, b) => b.phrase.length - a.phrase.length);
}

const ALLOWED_NON_ARG_SUFFIXES = new Set([
    '',
    'por favor',
    'porfa',
    'favor',
    'gracias',
    'muchas gracias',
    'ya',
    'ahora',
    'de una',
    'la cancion',
    'esta cancion',
    'el tema',
    'este tema',
    'la musica',
    'la pista',
    'la reproduccion',
    'la lista',
    'la cola',
    'la cancion por favor',
    'esta cancion por favor',
    'la cancion ya',
    'la musica por favor',
    'la musica ya',
]);

function isAllowedNonArgQuery(query) {
    if (!query) return true;
    const normalized = query.toLowerCase().trim();
    return ALLOWED_NON_ARG_SUFFIXES.has(normalized);
}

function isAllowedRequesterQuery(query) {
    if (!query || query === 'por favor' || query === 'porfa') return true;
    return /^(?:(?:esta|la|esa|ta|este|el|ese)(?: (?:cancion|tema|musica|pista))?|(?:cancion|tema|musica|pista))(?: (?:por favor|porfa))?$/.test(query);
}

function isPrepositionPara(phrase, query) {
    if (phrase !== 'para' || !query) return false;
    const firstWord = query.split(/\s+/)[0];
    return (
        firstWord.endsWith('ar') ||
        firstWord.endsWith('er') ||
        firstWord.endsWith('ir') ||
        firstWord.endsWith('le') ||
        firstWord.endsWith('les') ||
        firstWord.endsWith('me') ||
        firstWord.endsWith('te') ||
        firstWord.endsWith('se') ||
        firstWord.endsWith('nos') ||
        ['que', 'mi', 'ti', 'el', 'la', 'los', 'las', 'un', 'una', 'eso', 'esto', 'nada'].includes(firstWord)
    );
}

const COURTESY_PREFIXES = [
    'por favor puedes',
    'porfa puedes',
    'hazme el favor de',
    'hazme el favor y',
    'por favor',
    'porfa',
    'puedes',
    'favor de',
    'please',
    'can you',
];

/**
 * Checks if `text` begins directly with a command phrase from `phrases`.
 *
 * @param {string} text - Candidate text to inspect.
 * @param {Array<{ phrase: string, commandId: string }>} phrases - Ordered list of command phrases.
 * @returns {{ commandId: string, phrase: string, query: string, missingQuery: boolean } | null}
 */
function matchCommandAtStart(text, phrases) {
    if (!text) return null;
    for (const { phrase, commandId } of phrases) {
        if (text === phrase || text.startsWith(`${phrase} `)) {
            const rawQuery = text.slice(phrase.length).trim();
            if (phrase === 'quiero' && !/^(?:una?|dos|media|\d+) (?:horas?|minutos?) de /.test(rawQuery)) continue;
            const requiresArg = COMMANDS_WITH_ARGUMENTS.has(commandId);

            // Reject commands that do NOT take arguments if followed by arbitrary sentences
            if (!requiresArg && !(commandId === 'requester' ? isAllowedRequesterQuery(rawQuery) : isAllowedNonArgQuery(rawQuery))) {
                continue;
            }

            // Reject bare "para" when acting as a preposition (e.g. "para hacerle", "para que")
            if (isPrepositionPara(phrase, rawQuery)) {
                continue;
            }

            const query = requiresArg ? cleanQuery(rawQuery) : '';
            const missingQuery = requiresArg && !query;

            return {
                commandId,
                phrase,
                query,
                missingQuery,
            };
        }
    }
    return null;
}

/**
 * Searches for a command phrase in `rest`.
 * The command MUST immediately follow the wake word, optionally preceded only by
 * a strict polite courtesy expression (e.g. "por favor", "puedes").
 * Arbitrary conversational sentences between the wake word and the command are rejected.
 *
 * @param {string} rest - Text following the wake word.
 * @param {Array<{ phrase: string, commandId: string }>} phrases - Ordered list of command phrases.
 * @returns {{ commandId: string, phrase: string, query: string, missingQuery: boolean, filler?: string } | null}
 */
function matchCommandInRest(rest, phrases) {
    if (!rest) return null;

    // 1. Direct match at word 0 (immediately follows the wake word)
    const directMatch = matchCommandAtStart(rest, phrases);
    if (directMatch) {
        return {
            ...directMatch,
            filler: '',
        };
    }

    // 2. Strict courtesy prefix immediately before the command (e.g. "por favor", "porfa", "puedes")
    for (const prefix of COURTESY_PREFIXES) {
        if (rest === prefix || rest.startsWith(`${prefix} `)) {
            const afterPrefix = rest.slice(prefix.length).trim();
            const courtesyMatch = matchCommandAtStart(afterPrefix, phrases);
            if (courtesyMatch) {
                return {
                    ...courtesyMatch,
                    filler: prefix,
                };
            }
        }
    }

    return null;
}

module.exports = { buildPhraseList, matchCommandInRest };
