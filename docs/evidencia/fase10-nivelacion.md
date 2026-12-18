# Fase 10 · Nivelación musical

## Servicio 17.0.1-beta.5 · Escrituras de PCM agrupadas

El nivelador procesa los mismos bloques estéreo de 10 ms, pero entrega una sola escritura por bloque recibido de FFmpeg. Se comprobó la igualdad de los bytes PCM entre las dos versiones con las dos piezas y 16 tamaños de entrada aleatoria. Los resultados de sonoridad tras Opus coincidieron en los nueve casos locales de `scripts/leveling-check.js`.

Se probó el cambio en memoria antes de integrarlo en el código. Se reprodujeron las fuentes de fase 9 a velocidad real desde HTTP local, con DisTubeStream y FFmpeg. Se leyó un paquete de Opus cada 20 ms y se alternó el orden del control y el nivelador en cinco parejas por pieza. Las cifras son los máximos de esas cinco pasadas, equivalentes al p95 por rango más cercano. La CPU es tiempo acumulado de Node, sin contar FFmpeg. El primer paquete es del codificador local.

| Pieza | CPU control → primer nivelador (ms) | CPU control → agrupado (ms) | Primer paquete control → agrupado (ms) | Paquetes por pasada |
| --- | ---: | ---: | ---: | ---: |
| Violín | 625 → 1000 | 624 → 625 | 83,5 → 88,4 | 1500 |
| Piano | 860 → 953 | 875 → 844 | 85,1 → 82,7 | 1593 |

Con el nuevo procesamiento, el máximo de memoria RSS de las cuatro series fue 72 MiB. La amplitud RMS en el piano con multiplicadores manuales 1, 0,5 y 0 fue 3725,97, 1862,80 y 0. Estos valores son factores lineales de DisTubeStream. El control porcentual de la cola conserva la curva propia de DisTube. Los tiempos de Node varían con la carga del equipo. La comparación local no acredita el p95 de la latencia de red, ni la experiencia de escucha de un usuario.

[Registro local de ambas comparaciones](fase10-cpu.json)

## Servicio 17.0.1-beta.4 · Primera prueba de envío en Discord

El 18 de diciembre de 2026 se comparó el audio enviado desde el bot de pruebas en el canal vacío `Tests`. El bot oficial estaba ocupado. Se decodificaron los paquetes Opus que el reproductor entregó al emisor, incluidos los paquetes finales de silencio de Discord. Los datos de esta tabla miden la salida antes del transporte. La captura de otro cliente requiere una sesión aparte. El banco usó DisTubeStream, relay y FFmpeg con el volumen al 100 %. No ejecutó un comando /play ni modificó la cola del servidor.

| Fuente | LUFS-I control | LUFS-I nivelado | Pico nivelado (dBTP) | LRA control → nivelado (LU) |
| --- | ---: | ---: | ---: | ---: |
| Violín | −13,41 | −15,82 | −2,80 | 6,0 → 6,3 |
| Piano | −22,12 | −16,15 | −2,82 | 4,6 → 4,8 |
| YouTube de 19 s | — | −16,66 | −2,98 | — |
| Seno bajo | — | −16,56 | −15,74 | — |
| Seno medio | — | −16,27 | −15,75 | — |
| Seno alto | — | −16,11 | −9,31 | — |
| Intro silenciosa | — | −16,41 | −15,75 | — |

El máximo intervalo entre paquetes en los envíos nivelados fue 33,60 ms. El primer paquete de violín pasó de 97,78 a 102,00 ms y el de piano de 103,43 a 72,91 ms. Se midió a partir de la creación del flujo, sin el tiempo de conexión o búsqueda. Una pasada por caso no permite calcular percentiles fiables. La CPU acumulada de Node del violín pasó de 1266 a 1469 ms y la del piano de 1454 a 1438 ms. No se ha acreditado el límite propuesto del 10 % para CPU p95.

La prueba local simuló cuatro flujos a tiempo real con 750 paquetes cada uno en dos pasadas de 15 s por modo. El máximo intervalo fue 33 ms con nivelación y 39 ms sin ella. El primer paquete con entrada en bloques de 20 ms requiere un bloque adicional para anticipar picos. Las mediciones de CPU son del proceso completo. No se deduce de ellas el coste de cuatro servidores de Discord. Quedan por medir Spotify, un directo largo y la latencia audible en un cliente.

## Funcionamiento y límites

La beta coloca un transformador de PCM estéreo de 48 kHz por pista entre FFmpeg y el volumen manual de DisTube v5. El estimador con ponderación K sigue la energía de los dos canales y excluye silencios. El control de ganancia limita el aumento a 8×, se adapta a cambios de nivel y anticipa los picos con 10 ms de señal. Usa el mismo factor en ambos canales. El objetivo de −16 LUFS y el margen para −1,5 dBTP se verifican después con loudnorm. La reproducción en directo no conoce el futuro de la canción. Ni la sonoridad integrada exacta ni los picos reales después de cualquier códec están garantizados. El volumen manual se aplica después, por lo que al bajarlo la salida será más baja.

La beta local incluye la función habilitada. Para omitirla, establecer `PLAYBACK_LEVELING=false` en el entorno del servicio antes de reiniciar. Se respeta también el ajuste anterior `EXPERIMENTAL_PLAYBACK_LEVELING` si la nueva variable no se especifica. No se modifica la normalización de clips.

## Repetición

Las fuentes y sus licencias constan en [la fase 9](fase9-musica-discord.md). Con las dos grabaciones disponibles en `data/volume-sources`, ejecutar `node scripts/leveling-check.js` y `node scripts/leveling-load.js`. Para medir los envíos en el canal vacío, proporcionar el token del bot de prueba en `VOLUME_CAPTURE_BOT_TOKEN`, definir `BENCH_OUTGOING=1`, `BENCH_RELAY=1` y alternar `BENCH_CANDIDATE=0` y `1` al ejecutar `node scripts/discord-volume-probe.js`. Para una pieza, especificar `BENCH_MUSIC_FILE` con su ruta y `BENCH_CASE` con su alias. Para el vídeo, omitir la ruta y usar `BENCH_YOUTUBE=1`. La prueba con receptor separado usa el protocolo de fase 9 sin `BENCH_OUTGOING`.

[Datos de salida, pruebas locales y carga](fase10-nivelacion.json)
