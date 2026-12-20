'use strict';

// Only server-owned filters reach FFmpeg. Keep levels consistent after processing.
const filters = new Map([
    ['original', ''],
    ['echo', 'aecho=0.8:0.7:240:0.35'],
    ['reverb', 'aecho=0.75:0.6:29|43|67|97|137:0.35|0.28|0.22|0.16|0.12'],
    ['distortion', 'volume=4,asoftclip=type=tanh'],
    ['slow', 'atempo=0.8'],
    ['fast', 'atempo=1.25'],
    ['low', 'aresample=48000,asetrate=38400,aresample=48000,atempo=1.25'],
    ['high', 'aresample=48000,asetrate=60000,aresample=48000,atempo=0.8'],
    ['bass', 'bass=g=9:f=110'],
    ['phone', 'highpass=f=400,lowpass=f=3200'],
    ['robot', 'tremolo=f=55:d=1,highpass=f=130'],
]);

function clipFilter(effect = 'original') {
    if (!filters.has(effect)) throw new Error('Efecto no válido.');
    return [filters.get(effect), 'loudnorm=I=-16:TP=-1.5:LRA=11'].filter(Boolean).join(',');
}

module.exports = { clipFilter };
