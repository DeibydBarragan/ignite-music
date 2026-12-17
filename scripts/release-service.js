'use strict';

// Empaquetar solo los archivos necesarios. En CI se instala antes con npm ci --omit=dev.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const { version } = require('../package.json');
const target = process.platform + '-' + process.arch;
const tag = 'service-v' + version;
if (process.env.GITHUB_REF_NAME !== tag || !/^\d+\.\d+\.\d+(-beta\.\d+)?$/.test(version)) {
    throw Error('La etiqueta debe coincidir con service-v' + version);
}
const key = crypto.createPrivateKey({
    key: Buffer.from(process.env.IGNITE_SIGNING_KEY.trim(), 'base64'), format: 'der', type: 'pkcs8',
});
delete process.env.IGNITE_SIGNING_KEY;
const dir = path.join(root, 'dist');
fs.mkdirSync(dir, { recursive: true });
const name = 'service-' + target + '.tar.gz';
const file = path.join(dir, name);
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const metadata = { version, commit, repository: 'DeibydBarragan/ignite-music' };
fs.writeFileSync(path.join(dir, '.service-manifest.json'), JSON.stringify(metadata));
execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', [
    '-czf', file, '--exclude=.bin', '--exclude=.env*', '--exclude=cookies.txt',
    'index.js', 'shard.js', 'src', 'languages', 'node_modules', 'package.json', 'package-lock.json',
    '-C', 'dist', '.service-manifest.json',
], { cwd: root });
const data = JSON.stringify({
    ...metadata, target, name, kind: 'service', minDesktop: '1.1.0', size: fs.statSync(file).size,
    sha512: crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64'),
});
const signature = crypto.sign(null, Buffer.from(data), key).toString('base64');
fs.writeFileSync(path.join(dir, 'service-' + target + '.json'), JSON.stringify({ data, signature }));
