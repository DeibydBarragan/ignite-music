'use strict';

/**
 * Escapes regex special characters.
 * @param {string} str
 * @returns {string}
 */
function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripAccents(str) {
    return str
        .replace(/[áàäâ]/gi, 'a')
        .replace(/[éèëê]/gi, 'e')
        .replace(/[íìïî]/gi, 'i')
        .replace(/[óòöô]/gi, 'o')
        .replace(/[úùüû]/gi, 'u');
}

/**
 * Normalizes input text: lowercase, removes punctuation and collapses whitespace.
 *
 * @param {string} text
 * @returns {string}
 */
function normalizeText(text) {
    if (!text || typeof text !== 'string') return '';
    return stripAccents(text)
        .toLowerCase()
        .replace(/[¿?¡!.,;:()[\]{}"'\\/~_#*<>—–-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Parses a wake word string, comma-separated list, or array of strings into clean words.
 *
 * @param {string|string[]} [input]
 * @returns {string[]}
 */
function parseWakeWords(input) {
    if (!input) return ['ignite'];
    const rawList = Array.isArray(input) ? input : String(input).split(',');
    const cleaned = rawList
        .map((w) => normalizeText(w))
        .filter(Boolean);
    return cleaned.length > 0 ? cleaned : ['ignite'];
}

/**
 * Spellings Whisper may produce for a wake word. Only invented spellings belong here:
 * real words (night, but, book, box...) would turn normal speech into commands.
 */
const WAKE_WORD_PHONETIC_VARIANTS = Object.freeze({
    ignite: [
        'ignait', 'ignaite', 'inight', 'inayt', 'ignit',
        'ignayt', 'inite', 'ignete',
    ],
});

/**
 * Expands candidate wake words with their phonetic variants, sorted by length descending.
 * @param {string[]} candidateWakeWords
 * @returns {string[]}
 */
function getAllWakeWords(candidateWakeWords) {
    const set = new Set(candidateWakeWords.map((w) => w.toLowerCase()));
    for (const w of Array.from(set)) {
        const variants = WAKE_WORD_PHONETIC_VARIANTS[w];
        if (variants) {
            for (const v of variants) set.add(v);
        }
        // Whisper may write a compound as two words ("ignitebot" -> "ignite bot") and the reverse
        if (w.includes(' ')) {
            set.add(w.replace(/\s+/g, ''));
        } else if (w.length >= 8) {
            for (let i = 3; i <= w.length - 3; i++) set.add(`${w.slice(0, i)} ${w.slice(i)}`);
        }
    }
    return Array.from(set).sort((a, b) => b.length - a.length);
}

/**
 * Finds all wake word occurrences in normalized text anywhere in the sentence.
 *
 * @param {string} text - Normalized full transcription.
 * @param {string[]} candidateWakeWords - Normalized list of candidate wake words.
 * @returns {Array<{ wakeWord: string, prefix: string, rest: string, index: number }>}
 */
function findWakeWordOccurrences(text, candidateWakeWords) {
    if (!text || typeof text !== 'string') return [];
    const all = getAllWakeWords(candidateWakeWords);
    if (all.length === 0) return [];

    const pattern = new RegExp(`\\b(${all.map(escapeRegex).join('|')})\\b`, 'gi');
    const matches = [];
    let m;
    while ((m = pattern.exec(text)) !== null) {
        const wakeWord = m[1].toLowerCase();
        const prefix = text.slice(0, m.index).trim();
        const rest = text.slice(m.index + m[0].length).trim();
        matches.push({ wakeWord, prefix, rest, index: m.index });
    }
    return matches;
}

/**
 * Finds a matching wake word in normalized text (returns first occurrence or empty).
 * Compatible with Vosk receiver check.
 *
 * @param {string} text - Normalized full transcription.
 * @param {string[]} candidateWakeWords - Normalized list of candidate wake words.
 * @returns {{ matched: boolean, wakeWord?: string, rest?: string, prefix?: string }}
 */
function findWakeWordMatch(text, candidateWakeWords) {
    const occurrences = findWakeWordOccurrences(text, candidateWakeWords);
    if (occurrences.length > 0) {
        return {
            matched: true,
            wakeWord: occurrences[0].wakeWord,
            rest: occurrences[0].rest,
            prefix: occurrences[0].prefix,
        };
    }
    return { matched: false };
}

module.exports = { WAKE_WORD_PHONETIC_VARIANTS, normalizeText, parseWakeWords, findWakeWordMatch, findWakeWordOccurrences };
