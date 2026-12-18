# Fase 4: diagnóstico de WAV directo por el relay

Fecha: 2026-11-28. Se usó `node scripts/relay-format-diagnostic.js` con archivos sintéticos de 4 s servidos por HTTP local, descargados con yt-dlp, entregados por `StreamRelay` y decodificados con el FFmpeg del proyecto. No se modificó el reproductor ni se conectó a Discord durante este diagnóstico.

| Formato | FFmpeg `-seekable` | Bytes fuente/descarga | Solicitud al relay | PCM emitido | PCM esperado |
|---|---:|---:|---|---:|---:|
| WAV PCM 48 kHz | por defecto | 384.078 / 384.078 | `Range: bytes=0-`, HTTP 206 | 0 | 768.000 |
| WAV PCM 48 kHz | `0` | 384.078 / 384.078 | sin Range, HTTP 200 | 768.000 | 768.000 |
| MP3 | por defecto | 32.493 / 32.493 | `Range: bytes=0-`, HTTP 206 | 768.000 | 768.000 |
| MP3 | `0` | 32.493 / 32.493 | sin Range, HTTP 200 | 769.724 | 768.000* |

`*` El MP3 con `-seekable 0` emitió algunas muestras adicionales por padding/estimación de duración. El experimento no evalúa seek ni reconexión.

Los bytes de WAV llegan completos al relay. El fallo se manifiesta al decodificar el HTTP 206 emitido para un rango abierto mientras el tamaño final todavía es desconocido. La segunda variante (`-seekable 0`) evita la solicitud de rango y decodifica los cuatro segundos. Esta observación local explica los 5 frames de la prueba de fase 3, pero no demuestra aún que sea seguro cambiar el parámetro de FFmpeg para todas las fuentes. Un cambio tentativo en `src/music/relay.js` se revirtió al comprobar que no bastaba.

La normalización experimental no interviene: el problema se reproduce con la bandera apagada. Para corregir WAV directo en producción, evaluar `-seekable 0` aplicado a la fuente adecuada y verificar seek, reconexiones, MP3, YouTube, Spotify y streams en vivo. `src/music/relay.js` es un módulo preservado por `AGENTS.md`; este diagnóstico no lo reescribe.

## Continuación: seek de un segundo

El banco local se amplió para comparar `-ss 1` como argumento de salida, la posición que usa `DisTubeStream`. WAV con `-seekable 0` emitió 576.000 bytes PCM esperados para los 3 s restantes; WAV por defecto continuó en 0 bytes. MP3 por defecto emitió 576.000 bytes; MP3 con `-seekable 0` emitió 577.724 bytes, unos 9 ms adicionales. En ambos formatos `-seekable 0` hizo que FFmpeg pidiera HTTP 200 sin Range; el relay descargó todos los bytes de la fuente.

Esto cubre el seek local de un archivo finito y refuerza la hipótesis del HTTP 206. No cubre un stream en vivo, una reconexión a mitad de descarga ni una pista de proveedor remoto. Dado que `src/music/manager.js` aplica los argumentos de entrada FFmpeg a todas las fuentes, no se activó `-seekable 0` globalmente.

La fase de volumen sigue pendiente de una captura desde un cliente receptor para TTFA audible, picos, LUFS y cortes. Ajustar solo `targetrms` del candidato no satisface todas las señales: a 0,16, los tonos están cerca de −16 LUFS pero el ruido rosa/dinámico quedan en −17,52/−18,51; a 0,20, el ruido rosa mejora a −15,78 pero los tonos suben a ~−14 y la señal dinámica queda en −16,86. No se cambió el ajuste experimental a partir de esas pruebas.

## Verificación

`npm run check` pasa (184 archivos), `npm run lint` pasa y `npm run typecheck` pasa. No se repitió `npm test` por la indicación vigente del usuario de probar en el servidor actual; los fallos conocidos de la corrida anterior constan en fase 1. El diagnóstico local terminó con código 0 y sus archivos temporales se eliminaron.
