'use strict';

const { innertube } = require('../config');
const { USER_AGENT } = require('./innertube-util');

const ARTISTS = 'EgWKAQIgAWoKEAkQBRAKEAMQBA%3D%3D';

async function requestMusic(endpoint, payload, timeoutMs = 3000) {
    const res = await fetch('https://music.youtube.com/youtubei/v1/' + endpoint + '?prettyPrint=false', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({
            context: { client: {
                clientName: 'WEB_REMIX', clientVersion: '1.20240101.01.00',
                hl: innertube.hl, gl: innertube.gl,
            } },
            ...payload,
        }),
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw Object.assign(new Error('YouTube Music request failed'), { status: res.status });
    const data = await res.json();
    if (data?.error || !data) throw new Error('Invalid YouTube Music response');
    return data;
}

module.exports = { requestMusic, ARTISTS };
