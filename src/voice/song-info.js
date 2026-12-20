'use strict';

const { t, languages } = require('../core/i18n');

function languageOf(settings) {
    const code = String(settings?.language || 'es').replace('-', '_');
    return languages.has(code) ? code : languages.has(code.split('_')[0]) ? code.split('_')[0] : 'es';
}

function duration(seconds, lang) {
    const locale = lang.replace('_', '-');
    const format = (unit, value) => new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(value);
    const minutes = Math.floor(seconds / 60);
    return [minutes && format('minute', minutes), (seconds % 60 || !minutes) && format('second', seconds % 60)]
        .filter(Boolean).join(' ');
}

function songAnswer(command, queue, settings) {
    const song = queue?.songs?.[0];
    const lang = languageOf(settings);
    if (!song) return t(lang, 'voiceInfo.empty');
    if (command === 'remaining' && !song.isLive && Number.isFinite(song.duration) && song.duration > 0
        && Number.isFinite(queue.currentTime)) {
        const seconds = Math.max(0, Math.ceil(song.duration - queue.currentTime));
        return t(lang, 'voiceInfo.remaining', { time: duration(seconds, lang) });
    }
    const value = command === 'track' ? song.name : command === 'artist' ? song.uploader?.name : null;
    if (!value) return t(lang, 'voiceInfo.unknown');
    return t(lang, 'voiceInfo.' + command, { [command === 'track' ? 'title' : 'artist']: String(value).slice(0, 120) });
}

function sessionAnswer({ count, seconds }, settings) {
    const lang = languageOf(settings);
    return t(lang, 'voiceInfo.added', { count, time: duration(Math.round(seconds / 60) * 60, lang) });
}

module.exports = { songAnswer, sessionAnswer };
