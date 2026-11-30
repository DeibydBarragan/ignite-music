'use strict';

// Experimental streaming leveler: short RMS window plus sample peak limiter.
// It approximates loudness, but cannot guarantee integrated LUFS on all material.
const LEVELING_FILTER = 'dynaudnorm=framelen=20:gausssize=3:targetrms=0.16:peak=0.75:maxgain=16,alimiter=limit=0.75:level=false:attack=1';
const installed = new WeakSet();

function findFilterArgsGetter(filters) {
    for (let current = filters; current; current = Object.getPrototypeOf(current)) {
        const descriptor = Object.getOwnPropertyDescriptor(current, 'ffmpegArgs');
        if (descriptor?.get) return descriptor.get;
    }
    return null;
}

function installPlaybackLeveling(queue) {
    const filters = queue?.filters;
    if (!filters || installed.has(filters)) return false;
    const getter = findFilterArgsGetter(filters);
    if (!getter) return false;
    Object.defineProperty(filters, 'ffmpegArgs', {
        configurable: true,
        get() {
            const args = getter.call(this);
            return { ...args, af: [args.af, LEVELING_FILTER].filter(Boolean).join(',') };
        },
    });
    installed.add(filters);
    return true;
}

module.exports = { LEVELING_FILTER, installPlaybackLeveling };
