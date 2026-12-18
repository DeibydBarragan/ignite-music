# Fase 6: WAV directo y reconexión del relay

Fecha: 2026-11-28. Cambio: `src/music/manager.js` añade `seekable: 0` a los argumentos de entrada de FFmpeg. La opción experimental de nivelación permanece apagada por defecto.

## Criterio para aplicar el cambio

El diagnóstico local reproducible `node scripts/relay-reconnect-diagnostic.js` sirvió un MP3 de 12 s con `Content-Length` y soporte de `Range`. Cortó de forma confirmada el segundo GET tras 32 KiB. yt-dlp reanudó desde el byte 31.744 mediante HTTP 206. FFmpeg sin `-seekable 0` produjo 2.304.000 bytes PCM; con `-seekable 0` produjo 2.304.188 bytes (aproximadamente 1 ms adicional), ambos con salida 0 y sin errores. Esta prueba valida una reconexión del origen local; no reemplaza una prueba de red de proveedor real.

`node scripts/relay-format-diagnostic.js` comprobó además WAV/MP3 con inicio en 0 y seek al segundo 1. El WAV por defecto emitía 0 bytes PCM; con `-seekable 0` emitió 768.000 y 576.000 bytes esperados. MP3 decodificó en ambos modos; la opción produjo ~9 ms más de PCM en el MP3 finito de ese banco. Se acepta esa diferencia de duración para permitir que el WAV directo se reproduzca completo, pero debe observarse en pistas con encoder delay distinto.

## Prueba en Discord

Con autorización del usuario, `BENCH_RELAY=1 node scripts/discord-volume-probe.js` conectó el bot al canal vacío `Tests`, sirvió cuatro WAV sintéticos por HTTP local, pasó por yt-dlp/relay y reprodujo con `DisTubeStream` configurado con `seekable: 0`. Resultados completos en `fase6-discord-relay-wav.json`.

| Señal | Frames retirados por reproductor | Duración | Primer frame desde spawn | Errores |
|---|---:|---:|---:|---:|
| Quiet | 205 | 4.113 ms | 47,4 ms | 0 |
| Normal | 205 | 4.126 ms | 78,6 ms | 0 |
| Loud | 205 | 4.116 ms | 50,5 ms | 0 |
| Intro silenciosa | 305 | 6.113 ms | 48,0 ms | 0 |

El canal quedó libre al acabar. Estos tiempos miden el lado emisor después de la resolución de fuente. No hay captura de un cliente receptor ni medición de TTFA audible, LUFS de salida o cortes percibidos. No se probó una fuente YouTube/Spotify real ni un live indefinido.

## Validación pendiente

La configuración es compartida por los proveedores de `MusicManager`. Antes de concluir que no hay regresiones con fuentes externas, reproducir clips autorizados de YouTube/Spotify y un live en el servidor de prueba, incluyendo seek y reconexión. El nivelador sigue siendo un experimento independiente y apagado.

`npm run check` pasa (186 archivos), `npm run lint` pasa y `npm run typecheck` pasa. No se repitió `npm test` por la preferencia vigente del usuario de probar en el servidor actual; la corrida anterior y sus fallos se documentan en fase 1.
