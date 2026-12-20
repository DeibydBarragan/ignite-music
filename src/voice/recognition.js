'use strict';

const { getSseHub } = require('../api/sse');

// Never retain user IDs, transcripts or audio in the public status.
function createRecognition(guildId, notify = state => getSseHub().publish(guildId, 'voice.recognition', { state })) {
    const active = new Map();
    let state = 'waiting';
    let closed = false;
    let timer;
    const set = next => {
        if (closed || state === next) return;
        state = next;
        notify(state);
    };
    const refresh = () => {
        const stages = new Set(active.values());
        set(['executing', 'processing', 'listening'].find(stage => stages.has(stage)) || 'waiting');
    };
    notify(state);
    return {
        get state() { return state; },
        begin() {
            const id = Symbol();
            clearTimeout(timer);
            active.set(id, 'listening');
            refresh();
            return {
                stage(next) {
                    if (!active.has(id)) return;
                    active.set(id, next);
                    refresh();
                },
                finish(failed) {
                    if (!active.delete(id)) return;
                    if (active.size || (!failed && state !== 'executing')) return refresh();
                    if (failed) set('error');
                    timer = setTimeout(refresh, failed ? 3000 : 1200);
                    timer.unref();
                },
            };
        },
        close() {
            clearTimeout(timer);
            active.clear();
            set('offline');
            closed = true;
        },
    };
}

module.exports = { createRecognition };
