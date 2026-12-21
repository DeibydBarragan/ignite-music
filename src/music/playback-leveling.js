'use strict';

const { PcmLeveler } = require('./pcm-leveler');
const { bufferTrack, MAX_SECONDS } = require('./track-buffer');
const { trimIntro } = require('./intro-trimmer');
const { TTLCache } = require('../core/cache');
const settings = new WeakMap();
const installed = new WeakSet();
const leveled = new WeakSet();
const gains = new TTLCache({ ttlMs: 6 * 3600_000, maxSize: 1000 });
const playing = new WeakMap();

function trackInput(stream, limiter, queue) {
    const target = stream.stream;
    const song = queue?.songs?.[0];
    const source = song?.stream?.song || song;
    const duration = source?.duration || song?.duration || 0;
    const seek = stream.seekTime || 0;
    const filters = queue?.filters?.ffmpegArgs || {};
    const filtered = !!filters.af;
    const key = source?.source === 'youtube' && source.id && !filtered
        ? JSON.stringify([source.id, duration, filters]) : null;
    const decide = gain => {
        if (song) playing.set(song, gain);
        if (gain == null) return;
        limiter.setGain(gain);
        leveled.add(stream);
    };
    if (song?.isLive || source?.isLive || duration > MAX_SECONDS) return target;
    // Reuse the original decision across seeks, including a unity fallback.
    if (seek || (song && queue?._manualUpdate && playing.has(song))) {
        decide(song ? playing.get(song) ?? null : null);
        return target;
    }
    const cached = key ? gains.get(key) : undefined;
    if (cached !== undefined) {
        decide(cached);
        return target;
    }
    if (song) playing.delete(song);
    const remember = key ? gain => gains.set(key, gain) : undefined;
    return bufferTrack(target, {
        remember,
        complete: seconds => seconds > 0 && (filtered || !duration ||
            seconds >= duration - Math.min(2, duration * 0.03)),
        decide(gain) {
            if (gain != null) remember?.(gain);
            decide(gain);
        },
    });
}

// FFmpeg → full-track measurement → optional intro trim → fixed gain and
// peak protection → DisTube's own manual volume → Opus.
function levelStream(stream, queue, intro) {
    const volume = stream?.stream;
    if (!volume || typeof volume.vol !== 'number' || !volume.writable || installed.has(stream)) return false;
    const limiter = new PcmLeveler();
    const proxy = {
        get: () => volume.vol,
        set: value => { volume.vol = value; },
    };
    Object.defineProperty(limiter, 'vol', proxy);
    stream.stream = limiter;
    trimIntro(stream, queue?.songs?.[0], intro);
    const input = trackInput(stream, limiter, queue);
    if (input !== stream.stream) Object.defineProperty(input, 'vol', proxy);
    stream.stream = input;
    installed.add(stream);
    limiter.once('error', error => volume.destroy(error));
    limiter.once('close', () => {
        if (!limiter.readableEnded) volume.destroy();
    });
    volume.once('close', () => limiter.destroy());
    limiter.pipe(volume);
    return true;
}

function installPlaybackLeveling(queue, normalize = true, intro = undefined) {
    const voice = queue?.voice;
    if (!voice || typeof voice.play !== 'function') return false;
    settings.set(voice, { queue, normalize, intro });
    if (installed.has(voice)) return true;
    const play = voice.play;
    voice.play = function (stream) {
        const current = settings.get(this);
        if (current.normalize) levelStream(stream, current.queue, current.intro);
        else trimIntro(stream, current.queue.songs?.[0], current.intro);
        return play.call(this, stream);
    };
    installed.add(voice);
    return true;
}

module.exports = { levelStream, installPlaybackLeveling, isLeveled: stream => leveled.has(stream) };
