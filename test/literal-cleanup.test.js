'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const remove = require('rimraf');
assert.equal(require('rimraf/package.json').name, '@ignite/literal-cleanup');

test('installer cleanup accepts both callback forms and treats path metacharacters literally', async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ignite-clean-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const keep = path.join(dir, 'build1');
    const target = path.join(dir, 'build[12]');
    fs.mkdirSync(keep);
    fs.mkdirSync(target);
    await promisify(remove)(target);
    assert.ok(!fs.existsSync(target));
    await promisify(remove)(target, { maxBusyTries: 6 });
    assert.ok(fs.existsSync(keep));
    remove.sync(keep);
    assert.ok(!fs.existsSync(keep));
    assert.throws(() => remove.sync(''), /Expected a path/);
});
