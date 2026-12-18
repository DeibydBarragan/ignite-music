# Fase 2: nivelador de streaming experimental

Fecha: 2026-11-28. Ruta de referencia: Node/CommonJS + DisTube v5. El cambio de reproducción está apagado por defecto (`EXPERIMENTAL_PLAYBACK_LEVELING=false`). No hay normalización activa en producción.

## Decisión técnica

`loudnorm` dinámico de una pasada emitió el primer PCM de una fuente sintética en tiempo real a ~2.550 ms, frente a ~39 ms sin filtro. No satisface el límite de TTFA propuesto en fase 1. El candidato rápido usa `dynaudnorm` (20 ms de ventana, 3 frames de suavizado, RMS objetivo 0,16, ganancia máxima 16) seguido de `alimiter` con límite de amplitud 0,75 y `attack=1`. Es una aproximación por RMS y pico de muestra, no una garantía matemática de -16 LUFS ni -1,5 dBTP para cualquier canción.

`src/music/playback-leveling.js` añade el candidato después de los filtros de usuario en el `-af` que DisTube construye por cola, para que el limitador actúe al final. `src/music/events.js` lo instala al crear la cola únicamente cuando la bandera está activada; `src/config.js` la define como falsa por defecto. No se cambió el control de volumen ni los filtros visibles.

## Salida local medida con FFmpeg 6.1.1

Se midió la salida del candidato con `loudnorm` solo como analizador. Todos los clips son sintéticos de 8 s a 48 kHz; el silencio permaneció en −inf LUFS/−inf dBTP.

| Entrada | LUFS-I de salida | True peak de salida |
|---|---:|---:|
| Seno bajo (pico −30 dBFS) | −16,36 | −13,35 dBTP |
| Seno normal (pico −16 dBFS) | −16,05 | −12,97 dBTP |
| Seno alto (pico −6 dBFS) | −15,95 | −12,91 dBTP |
| Ruido rosa | −17,52 | −4,27 dBTP |
| Ruido rosa con cambio de nivel | −18,51 | −3,74 dBTP |

El primer PCM de una fuente `-re` local fue 46,9 ms sin filtro y 46,8 ms con el candidato en una corrida. Estas cifras dependen del host; no son TTFA audible.

## Prueba en el servidor actual

Se repitieron cuatro señales en el canal `Tests` vacío usando `DisTubeStream` con el candidato y una conexión de voz real. El JSON íntegro está en `fase2-discord-candidate.json`. El primer frame que leyó el reproductor llegó a 78,3/49,1/49,7/47,7 ms para quiet/normal/loud/intro silenciosa. Las duraciones fueron aproximadamente 4,1 s por tono y 6,1 s con intro; se leyeron 205/305 frames, no hubo errores y el mayor intervalo entre frames del emisor fue 35,6 ms. La prueba de control sin filtro se documenta en `fase1-discord-current.json`. No hubo cliente receptor para medir volumen audible, cortes o TTFA de recepción.

## Estado y siguiente validación

El candidato arranca rápido en estas pruebas, pero el ruido rosa quedó 1,52 LU y la señal dinámica 2,51 LU por debajo de −16. También falta medir la combinación con filtros de usuario, CPU en cargas simultáneas, Spotify y un stream en vivo. Por eso la bandera permanece apagada. No se cumple todavía la aceptación de fase 2. La [fase 8](fase8-receptor-discord.md) añadió cinco comparaciones desde un segundo bot receptor, incluida una ventana de 9 s de YouTube; aún no mide la salida audible de un cliente.

La [verificación de integración](fase3-integracion-volumen.md) confirmó que la bandera activa llega a FFmpeg por `MusicManager` con un MP3 directo y que el reproductor emite 205 frames durante ~4,15 s. Esta prueba sigue siendo del lado emisor.

Para ensayarlo en una instancia de prueba, fijar `EXPERIMENTAL_PLAYBACK_LEVELING=true` en el entorno del bot y reiniciarlo; ejecutar el protocolo de captura del cliente receptor de fase 1 y comparar con la misma fuente y volumen. Conservar la bandera apagada en el bot habitual hasta cumplir los criterios de TTFA, LUFS, picos, cortes y CPU con muestras reales.

## Verificación

`npm run check` pasa (183 archivos), `npm run lint` pasa y `npm run typecheck` pasa. Una comprobación directa de la composición confirma la bandera apagada, el filtro de usuario conservado y el limitador al final de la cadena. No se repitió `npm test` por la indicación de probar en el servidor actual; en fase 1 se documentaron sus 20 fallos del entorno/árbol existente. Tras esta prueba, una consulta al servidor mostró 0 miembros en `Tests`.
