# Validación de Discord y recuperación · 20 de diciembre de 2026

Dos bots en el canal vacío Tests. Emisión del servicio por relay y recepción de Opus por una segunda cuenta. Una pareja por caso. Las cifras describen esta ejecución, sin estimar percentiles ni garantizar resultados en otras redes.

| Fuente | LUFS-I antes → después | dBTP recibidos antes → después | Primer paquete ms antes → después | Mayor intervalo ms antes → después | CPU Node + FFmpeg ms después | RSS Node MiB después |
|---|---|---|---|---|---|---|
| Tono bajo | -33,11 → -16,51 | -32,53 → -15,74 | 248 → 250 | 64 → 55 | 141 + 32 | 73,1 |
| Tono alto | -9,10 → -16,12 | -8,76 → -15,74 | 250 → 239 | 55 → 62 | 251 + 0 | 73,5 |
| Piano local | -22,12 → -16,15 | -7,81 → -2,82 | 235 → 219 | 65 → 66 | 1063 + 94 | 77,4 |
| Silencio inicial | -16,36 → -16,27 | -15,75 → -15,75 | 225 → 238 | 56 → 72 | 171 + 16 | 74,1 |

En las tres primeras filas se activa la normalización. En la última se mantiene activa y se compara el recorte de entrada, que eliminó 1,92 s. Ningún error del emisor, de decodificación ni intervalo superior a 500 ms en las ocho capturas. El primer paquete puede contener silencio. La CPU es tiempo acumulado de proceso, sujeto a la resolución del contador de Windows.

## Repetición

Con el servicio habitual detenido, el canal vacío y las credenciales de prueba configuradas en privado según el banco de volumen, ejecutar `node scripts/volume-paired-benchmark.js CASO 13` para quiet, loud y music_piano. Usar BENCH_COMPARE_INTRO=1 solo para leading_silence. Elegir otro número de repetición para conservar capturas anteriores. Los JSON locales en `data/volume-captures/*-r13-*` contienen la comparación y los contadores del emisor. No publicar audio, credenciales ni identificadores.

## Voz y continuidad

El bot auxiliar emitió voz sintética en español. Se probó el flujo de recepción, detección, transcripción y clasificación, sin ejecutar acciones sobre la cola. Se reconocieron la consulta de canción (558 ms de transcripción), radio (705 ms) y DJ con duración y restricciones (679 ms). Se descartó la frase sin palabra de activación. Queda por contrastar con hablantes reales, ruido y uso simultáneo.

En local, `node scripts/relay-reconnect-diagnostic.js` provocó un corte HTTP y recuperó ambos casos mediante 206 desde el byte 31744. FFmpeg terminó con código 0 en ambos. `node scripts/verify-advanced-playback.js` eliminó 2,92 s de una entrada de 4 s. No se simuló una caída del servidor de Discord.
