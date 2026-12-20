'use strict';

// Legacy cleanup calls only. The installer supplies literal paths, never globs.
const fs = require('node:fs');
const path = require('node:path');

function literal(input) {
    if (typeof input !== 'string' || !input.trim()) throw new TypeError('Expected a path');
    const target = path.resolve(input);
    const relative = path.relative(target, process.cwd());
    if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))
        || path.parse(target).root === target) throw Error('Unsafe cleanup path');
    return target;
}

function options(opts) {
    return { recursive: true, force: true, maxRetries: opts?.maxBusyTries ?? 3 };
}

function remove(file, opts, callback) {
    if (typeof opts === 'function') return fs.rm(literal(file), options(), opts);
    return fs.rm(literal(file), options(opts), callback);
}

remove.sync = (file, opts) => fs.rmSync(literal(file), options(opts));
module.exports = remove;
