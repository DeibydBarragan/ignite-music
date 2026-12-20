'use strict';

const clips = require('../../music/soundboard-clips');
const { sendProblem } = require('../contracts');

function register(router) {
    router.post('/soundboard/clips/youtube/prepare', async (req, res) => {
        try {
            res.json(await clips.prepare(req.body?.videoId));
        } catch {
            sendProblem(res, 422, 'PREPARATION_FAILED', 'No se pudo preparar el audio.');
        }
    });

    router.get('/soundboard/clips/youtube/metadata', async (req, res) => {
        try {
            res.json(await clips.metadata(req.query.id));
        } catch {
            sendProblem(res, 422, 'VIDEO_UNAVAILABLE', 'No se pudo consultar el video.');
        }
    });

    router.get('/soundboard/clips/youtube/waveform', async (req, res) => {
        try {
            const image = await clips.waveform({
                videoId: req.query.id,
                startSeconds: req.query.start,
                endSeconds: req.query.end,
            });
            res.setHeader('Content-Type', 'image/png');
            res.setHeader('Cache-Control', 'private, max-age=1800');
            res.send(image);
        } catch {
            sendProblem(res, 422, 'WAVEFORM_FAILED', 'No se pudo generar la forma de onda.');
        }
    });

    router.post('/soundboard/clips/youtube/preview', async (req, res) => {
        try {
            const audio = await clips.preview(req.body || {});
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('X-Ignite-Clip-Effect', req.body?.effect ?? 'original');
            res.setHeader('Cache-Control', 'no-store');
            res.send(audio);
        } catch {
            sendProblem(res, 422, 'EXTRACTION_FAILED', 'No se pudo preparar el audio.');
        }
    });
}

module.exports = { register };
