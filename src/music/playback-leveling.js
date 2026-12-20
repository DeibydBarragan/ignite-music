'use strict';

const { PcmLeveler } = require('./pcm-leveler');
const { trimIntro } = require('./intro-trimmer');
const settings = new WeakMap();
const installed = new WeakSet();

// DisTubeStream.spawn() pipes FFmpeg to .stream. Its original transformer is
// already connected to the Opus encoder. Keep it downstream for manual volume.
function levelStream(stream) {
    const volume = stream?.stream;
    if (!volume || typeof volume.vol !== 'number' || !volume.writable || installed.has(stream)) return false;
    const leveler = new PcmLeveler();
    Object.defineProperty(leveler, 'vol', {
        get: () => volume.vol,
        set: value => { volume.vol = value; },
    });
    stream.stream = leveler;
    installed.add(stream);
    // DisTube handles errors on the original transformer. Propagate teardown
    // both ways, including a skip before FFmpeg has produced its first block.
    leveler.once('error', error => volume.destroy(error));
    leveler.once('close', () => {
        if (!leveler.readableEnded) volume.destroy();
    });
    volume.once('close', () => leveler.destroy());
    leveler.pipe(volume);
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
        if (current.normalize) levelStream(stream);
        trimIntro(stream, current.queue.songs?.[0], current.intro);
        return play.call(this, stream);
    };
    installed.add(voice);
    return true;
}

module.exports = { levelStream, installPlaybackLeveling, isLeveled: stream => installed.has(stream) };
