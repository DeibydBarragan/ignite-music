'use strict';

const clips = require('../../music/soundboard-clips');
const { sendProblem } = require('../contracts');

function register(router) {
    router.post('/soundboard/clips/youtube/prepare', async (req, res) => {
        try {
            res.json(await clips.prepare(String(req.body?.videoId || '')));
        } catch (error) {
            sendProblem(res, 422, 'PREPARATION_FAILED', error.message || 'No se pudo preparar el audio.');
        }
    });

    router.get('/soundboard/clips/youtube/metadata', async (req, res) => {
        try {
            res.json(await clips.metadata(String(req.query.id || '')));
        } catch (error) {
            sendProblem(res, 422, 'VIDEO_UNAVAILABLE', error.message || 'No se pudo consultar el video.');
        }
    });

    router.get('/soundboard/clips/youtube/waveform', async (req, res) => {
        try {
            const image = await clips.waveform({
                videoId: String(req.query.id || ''),
                startSeconds: req.query.start,
                endSeconds: req.query.end,
            });
            res.setHeader('Content-Type', 'image/png');
            res.setHeader('Cache-Control', 'private, max-age=1800');
            res.send(image);
        } catch (error) {
            sendProblem(res, 422, 'WAVEFORM_FAILED', error.message || 'No se pudo generar la forma de onda.');
        }
    });

    router.post('/soundboard/clips/youtube/preview', async (req, res) => {
        try {
            const audio = await clips.preview(req.body || {});
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Cache-Control', 'no-store');
            res.send(audio);
        } catch (error) {
            sendProblem(res, 422, 'EXTRACTION_FAILED', error.message || 'No se pudo preparar el audio.');
        }
    });
}

module.exports = { register };
