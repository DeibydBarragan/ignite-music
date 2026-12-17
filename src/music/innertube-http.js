'use strict';

const config = require('../config');
const { USER_AGENT, CLIENT_VERSION } = require('./innertube-util');

async function postInnertube(endpoint, payload, timeoutMs = 3500) {
    const res = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
            context: {
                client: {
                    clientName: 'WEB',
                    clientVersion: CLIENT_VERSION,
                    hl: config.innertube.hl,
                    gl: config.innertube.gl,
                },
            },
            ...payload,
        }),
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
        const error = new Error(`YouTube Innertube ${endpoint} HTTP ${res.status}`);
        throw Object.assign(error, { status: res.status });
    }
    return res.json();
}

module.exports = { postInnertube };
