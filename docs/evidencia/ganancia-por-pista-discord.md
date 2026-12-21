# Ganancia por pista en Discord · 21 de diciembre de 2026

Prueba de la copia de trabajo de Ignite Music sobre ba5cd17. Dos bots en el canal de voz vacío `Tests`, con el servicio habitual detenido. El primero reprodujo cada muestra una vez sin nivelación y otra con la nueva ruta. El segundo recibió y decodificó los paquetes de voz. El recorte de introducciones quedó desactivado.

## Contraste dentro de la canción

Tono de 997 Hz, seis segundos en tres secciones iguales. La amplitud central es diez veces la inicial. Se midió el RMS del segundo central de cada sección en el WAV recibido, lejos de las transiciones.

| Sección | Sin ajuste (dBFS) | Con ajuste (dBFS) | Cambio (dB) |
| --- | ---: | ---: | ---: |
| Introducción | −32,045 | −38,414 | −6,369 |
| Parte fuerte | −12,049 | −18,413 | −6,364 |
| Cierre | −32,057 | −38,419 | −6,362 |

El contraste entre la introducción y la parte fuerte pasó de 19,996 a 20,001 dB. La diferencia máxima entre los tres ajustes medidos fue 0,007 dB tras Opus y Discord. Antes de Opus, `test/track-gain.test.js` comprueba muestra por muestra el multiplicador constante en una señal que no activa la protección de picos. El limitador sí puede reducir transitorios.

## Recepción

FFmpeg midió la sonoridad integrada y el pico real de las capturas. Las flechas indican control → ganancia por pista. Los tiempos van desde el arranque de la reproducción con la URL resuelta hasta el primer paquete en el segundo bot. Excluyen la conexión al canal y la búsqueda. No equivalen al tiempo hasta oír música.

| Caso | LUFS | Pico real (dBTP) | Primer paquete (ms) | Intervalo máximo (ms) |
| --- | ---: | ---: | ---: | ---: |
| `music_piano` | −22,12 → −16,20 | −7,81 → −2,76 | 222 → 388 | 111 → 101 |
| `music_violin` | −13,43 → −16,08 | 0,01 → −2,79 | 230 → 354 | 590 → 250 |
| `youtube` | −23,56 → −16,02 | −7,16 → −2,96 | 215 → 271 | 145 → 340 |
| `quiet` | −33,11 → −16,11 | −32,19 → −15,73 | 435 → 284 | 294 → 159 |
| `loud` | −9,12 → −16,10 | −8,76 → −15,75 | 230 → 350 | 82 → 146 |
| `leading_silence` | −19,23 → −15,98 | −18,76 → −15,69 | 239 → 380 | 127 → 121 |
| `track_contrast` | −10,10 → −16,49 | −8,89 → −15,25 | 208 → 343 | 261 → 161 |

En estas 14 reproducciones no se registraron errores del emisor ni del decodificador. Solo hubo un intervalo superior a 500 ms, en el violín sin ajuste. Las dos piezas musicales proceden de archivos locales servidos por HTTP. El caso `youtube` usa el video público de 19 s del banco. El piano se capturó antes de añadir el indicador `levelingApplied` al informe. Los otros seis casos registraron el indicador activo en la segunda pasada y desactivado en la primera.

El rango de sonoridad del piano pasó de 4,6 a 4,8 LU y el del violín de 3,1 a 3,0 LU. El tono con dos segundos de silencio inicial superó −40 dBFS a los 1,947 s y 1,967 s de los WAV recibidos respectivamente. El emisor informó cero segundos recortados en ambas pasadas.

Una pareja por caso solo permite describir estas reproducciones. El receptor concatena los paquetes que recibe sin reconstruir los perdidos. Los recuentos de emisión y recepción difieren, así que los intervalos entre paquetes no demuestran continuidad audible en todos los clientes.

## Comprobación local de cuatro minutos

Se inyectó PCM estéreo a 48 kHz y 16 bits directamente en `levelStream`, con una identidad de YouTube simulada para probar la caché. Tono de 997 Hz con amplitud 1200 durante los primeros y últimos 30 s y 12000 durante los 180 s centrales. Primer bloque a los 274 ms en frío y 7 ms al repetir. Las dos salidas de 46 080 000 bytes tuvieron el mismo SHA-256. Se excluyen descarga, decodificación, Opus y red. Una fuente lenta puede superar los 12 s de análisis y reproducirse con ganancia unitaria y limitador.

## Repetir la prueba de voz

1. Usar un canal de voz `Tests` vacío, con el bot emisor libre y el servicio habitual detenido. Configurar el bot emisor del proyecto y un segundo bot en `VOLUME_CAPTURE_BOT_TOKEN` de forma privada. Para las muestras musicales se necesitan `brahms-waltz.ogg` y `jazz-violin.ogg` de la fase 9 en `data/volume-sources`.
2. Dejar desactivados `BENCH_COMPARE_INTRO` y `BENCH_OUTGOING`. Ejecutar `node scripts/volume-paired-benchmark.js track_contrast 15` con un número de repetición libre. Cambiar el primer argumento por el caso que se quiera medir. Ejecutarlos de uno en uno.
3. Revisar `data/volume-captures/<caso>-r15-comparison.json`. El caso de contraste incluye los tres cambios en `difference.sectionGainDb` y la separación máxima en `difference.gainSpreadDb`. Esta serie usó el número 14. Las capturas y los registros se mantienen fuera del repositorio.
