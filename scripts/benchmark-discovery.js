'use strict';

// Medición local sin tokens, red externa ni apertura de sesiones de voz.
// Los dos servidores usan el mismo Node y la misma demora de proveedor.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { createRequire } = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');
const assertSecret = randomBytes(32).toString('hex');
process.env.API_SECRET = assertSecret;
const sample = require('../test/fixtures/innertube-discovery.json');
const original = global.fetch;
const n = Number(process.argv[3] || 60);
const latency = Number(process.argv[4] || 35);
let calls = 0;

function mockBody(continued) {
    const data = structuredClone(continued ? sample.continuation : sample.search);
    const sections = sample.search.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents;
    const rows = Array.from({ length: 20 }, (_, i) => {
        const row = structuredClone(sections[0].itemSectionRenderer.contents[0]);
        row.videoRenderer.videoId = 'video' + String((continued ? 20 : 0) + i).padStart(6, '0');
        return row;
    });
    if (continued) {
        data.onResponseReceivedCommands = [{ appendContinuationItemsAction: {
            targetId: 'search-feed', continuationItems: [{ itemSectionRenderer: { contents: rows } }],
        } }];
    } else {
        data.contents.twoColumnSearchResultsRenderer.primaryContents.sectionListRenderer.contents[0]
            .itemSectionRenderer.contents = rows;
    }
    return JSON.stringify(data);
}

const fixtures = [mockBody(false), mockBody(true)];
global.fetch = async (url, options) => {
    assert.equal(new URL(url).hostname, 'www.youtube.com');
    calls++;
    await delay(latency);
    return new Response(fixtures[Number(!!JSON.parse(options.body).continuation)]);
};

async function start(root) {
    const load = createRequire(path.resolve(root, 'package.json'));
    const { ApiOps } = load('./src/music/api-ops');
    const music = {};
    music.apiOps = new ApiOps(music);
    load('./src/api/v1/ops/discovery').register(music.apiOps);
    const app = load('express')();
    app.use('/api/v1', load('./src/api/v1/router').createRouter({ music }));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server;
}

async function measure(server, q, mode, cursor) {
    const url = new URL('http://127.0.0.1:' + server.address().port + '/api/v1/search');
    url.searchParams.set('q', q);
    url.searchParams.set('limit', '12');
    if (mode !== 'legacy') url.searchParams.set('paged', '1');
    if (cursor) url.searchParams.set('cursor', cursor);
    const before = calls;
    const t = performance.now();
    const response = await original(url, { headers: { Authorization: 'Bearer ' + assertSecret } });
    const data = await response.json();
    const elapsed = performance.now() - t;
    assert.equal(response.status, 200);
    assert.equal(data.results.length, 12);
    if (mode === 'legacy') assert.ok(!('nextCursor' in data));
    else assert.ok(data.nextCursor);
    return { data, elapsed, requests: calls - before };
}

function percentiles(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const at = p => +sorted[Math.ceil(n * p) - 1].toFixed(2);
    return { p50: at(0.5), p95: at(0.95) };
}

async function main() {
    if (!process.argv[2] || n < 10 || n > 1000) throw Error('Indica la carpeta de la versión anterior y 10–1000 muestras');
    const servers = {};
    try {
        servers.legacy = await start(process.argv[2]);
        servers.paged = await start(path.join(__dirname, '..'));
        const values = { legacy: [], paged: [], next: [] };
        const requests = { legacy: 0, paged: 0, next: 0 };
        global.gc?.();
        const startHeap = process.memoryUsage().heapUsed;
        for (let i = -5; i < n; i++) {
            const query = 'fixture-' + i;
            const results = {};
            for (const mode of i % 2 ? ['legacy', 'paged'] : ['paged', 'legacy']) {
                results[mode] = await measure(servers[mode], query, mode);
            }
            results.next = await measure(servers.paged, query, 'next', results.paged.data.nextCursor);
            const ids = mode => results[mode].data.results.map(item => item.id);
            assert.deepEqual(ids('legacy'), ids('paged'));
            assert.equal(new Set([...ids('paged'), ...ids('next')]).size, 24);
            if (i < 0) continue;
            for (const mode of Object.keys(values)) {
                values[mode].push(results[mode].elapsed);
                requests[mode] += results[mode].requests;
            }
        }
        global.gc?.();
        const combinedHeapDelta = process.memoryUsage().heapUsed - startHeap;
        const times = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, percentiles(v)]));
        const delta = 100 * (times.paged.p95 / times.legacy.p95 - 1);
        process.stdout.write(JSON.stringify({ node: process.version, n, latency, times, requests,
            combinedHeapDelta, duplicates: 0, regressionPercent: +delta.toFixed(2) }) + '\n');
        if (delta > 10) process.exitCode = 1;
    } finally {
        global.fetch = original;
        for (const server of Object.values(servers)) server.close();
    }
}

main().catch(error => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
