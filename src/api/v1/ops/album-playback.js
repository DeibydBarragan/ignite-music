'use strict';

const { Playlist, Song } = require('distube');
const { bot } = require('../../../config');
const { ApiError } = require('../../contracts');

const albumUrl = /^https:\/\/music\.youtube\.com\/browse\/(MPRE[\w-]{4,124})$/;

// Resolve every page before joining voice. Only the catalog supplies video IDs.
async function resolveAlbum(music, query) {
    const albumId = albumUrl.exec(query)?.[1];
    if (!albumId) return null;
    const songs = [];
    const seen = new Set();
    let album;
    let omitted = 0;
    let cursor;
    const deadline = Date.now() + 12000;
    do {
        if (seen.has(cursor) || seen.size > Math.ceil(bot.maxPlaylistSize / 15) + 2 || Date.now() >= deadline) {
            throw new ApiError(502, 'ALBUM_INCOMPLETE', 'No se pudo obtener el álbum completo.');
        }
        seen.add(cursor);
        const page = await music.apiOps.run('discovery.catalog', { action: 'album', albumId, cursor, limit: 15 });
        album = page.album;
        for (const { song } of page.results) {
            if (!song) {
                omitted++;
                continue;
            }
            if (songs.length >= bot.maxPlaylistSize) {
                throw new ApiError(422, 'ALBUM_LIMIT', 'El álbum supera el límite de canciones por lista.');
            }
            songs.push(new Song({
                source: 'youtube', playFromSource: true, plugin: music.youtube,
                id: song.id, name: song.title, url: song.url, thumbnail: song.albumArt,
                duration: song.duration, uploader: { name: song.artist },
            }));
        }
        cursor = page.nextCursor;
    } while (cursor);
    if (!songs.length) throw new ApiError(422, 'ALBUM_EMPTY', 'No hay pistas disponibles en este álbum.');
    const playlist = new Playlist({
        source: 'youtube', songs, id: albumId, name: album.title, url: query, thumbnail: album.cover,
    });
    return { playlist, omitted };
}

module.exports = { resolveAlbum };
