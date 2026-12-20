'use strict';

// Adapt the writable stream expected by @discordjs/node-pre-gyp 0.4.x
// to tar 8's input API. Used only during installation of native Opus.
const tar = require('tar8');
const { Writable } = require('node:stream');

function extract({ cwd, strip, onentry }) {
    const chunks = [];
    let bytes = 0;
    return new Writable({
        write(chunk, _, done) {
            bytes += chunk.length;
            if (bytes > 32 * 1024 * 1024) return done(new Error('Opus archive exceeds size limit'));
            chunks.push(chunk);
            done();
        },
        final(done) {
            tar.extract({ cwd, strip, onEntry: onentry, strict: true, input: Buffer.concat(chunks) })
                .then(() => done(), done);
        },
    });
}

module.exports = { ...tar, extract };
