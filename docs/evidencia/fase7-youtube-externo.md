# Fase 7: fuente YouTube externa con `seekable: 0`

Fecha local: 2026-11-29. Se reprodujo una vez el video público corto [Me at the zoo](https://www.youtube.com/watch?v=jNQXAC9IVRw) en el canal `Tests` vacío, por autorización del usuario. Se eligió una pista pública ajena al historial del servidor. yt-dlp resolvió duración de 19 s, formato 251 (Opus) y URL de audio. Spotify no se probó porque `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET` no están configurados; no se inspeccionaron secretos.

El probe `BENCH_YOUTUBE=1 node scripts/discord-volume-probe.js` usó `YouTubePlugin`, yt-dlp, relay, FFmpeg con `seekable: 0`, Opus y conexión de voz real. La corrida válida está en `fase7-youtube-discord.json`: 955 frames retirados por el reproductor durante 19.111 ms, primer frame 49 ms después de iniciar el stream, mayor intervalo entre frames del emisor 32 ms, cero errores. El bot salió y una consulta posterior mostró cero miembros en `Tests`.

El primer intento se descartó: el propio probe tenía un timeout de 15 s esperando `Idle`, menor que la duración del video. Se amplió a 35 s y se añadió un listener de errores al `AudioPlayer`; el segundo intento terminó normalmente. Los tiempos medidos empiezan después de la resolución y de la unión de voz. No son TTFA audible ni prueban cortes del lado receptor.

La prueba respalda la reproducción de esta fuente YouTube con la configuración actual. No cubre otras pistas, Spotify, un live indefinido, reconexión a un proveedor remoto ni LUFS/picos del audio recibido. El nivelador experimental sigue apagado por defecto.
