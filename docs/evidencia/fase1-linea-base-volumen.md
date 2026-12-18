# Fase 1: línea base de volumen y reproducción

Fecha: 2026-11-28. Rama `feature/rust-migration`, HEAD `28e4eda8e760f0dd02df2c74cd0bc0284e8c186e`. El árbol tenía cambios previos ajenos a esta tarea; no se alteraron.

## Alcance y ruta observada

Solo se midió el Node/CommonJS de referencia. `src/music/manager.js` configura DisTube v5 y FFmpeg con `reconnect`, `reconnect_streamed` y `reconnect_delay_max`; no añade filtro de normalización. `src/music/events.js` selecciona `FFMPEG_PATH`, `ffmpeg-static` o `ffmpeg` en PATH. El volumen predeterminado de la cola es `config.bot.defaultVolume` (100 por defecto), configurado al crear cola. El valor de Ignite Sound (-16 LUFS / -1,5 dBTP) se conserva como referencia, no como ajuste aplicado al playback.

El 2026-11-28 se conectó temporalmente el bot al canal vacío `Tests` del servidor actual, por autorización expresa del usuario, para reproducir cuatro señales sintéticas. No se reprodujo contenido de producción ni se modificó la ruta de playback. La conexión real permitió observar el emisor, pero no hubo un cliente receptor con captura de audio.

## Método local reproducible

Ejecutar desde la raíz: `node scripts/volume-baseline.js`. `BENCH_DURATION=8` controla la duración; `FFMPEG_PATH` permite fijar binario. Se crean señales sintéticas de 48 kHz en una carpeta temporal y se borran al terminar. Incluye tres tonos, tono con intro silenciosa, silencio digital, ruido rosa con semillas fijas y ruido rosa con cambio brusco de nivel. FFmpeg `loudnorm` corre solo en modo de análisis para informar LUFS integrados, true peak y LRA. La pasada PCM mide tiempo desde el spawn de FFmpeg hasta el primer bloque de bytes PCM, duración completa y CPU reportada por FFmpeg (`-benchmark`).

| Caso sintético (8 s; intro de silencio suma 2 s) | LUFS-I | dBTP | LRA | Primer bloque PCM | FFmpeg wall | CPU FFmpeg |
|---|---:|---:|---:|---:|---:|---:|
| Quiet, seno 997 Hz | -33.05 | -30.00 | 0.00 | 37.74 ms | 46.33 ms | 0 ms* |
| Normal, seno 997 Hz | -19.05 | -16.00 | 0.00 | 38.04 ms | 46.41 ms | 0 ms* |
| Loud, seno 997 Hz | -9.05 | -6.00 | 0.00 | 39.14 ms | 47.48 ms | 0 ms* |
| Intro silenciosa + normal | -19.11 | -16.00 | 1.80 | 38.28 ms | 48.17 ms | 0 ms* |
| Silencio digital | -inf | -inf | 0.00 | 37.98 ms | 48.97 ms | 0 ms* |
| Ruido rosa, amplitud 0.12, semilla fija | -33.11 | -20.16 | 0.10 | 38.55 ms | 47.63 ms | 16 ms |
| Ruido rosa, cambio de nivel a mitad, semilla fija | -26.83 | -13.76 | 18.40 | 38.50 ms | 47.01 ms | 0 ms* |

Host: Windows 10 (build 26300), x64, 16 procesadores lógicos. FFmpeg 6.1.1 essentials (ffmpeg-static). `*` Resolución/granularidad de CPU reportada por FFmpeg en estas ejecuciones muy cortas; 0 ms significa menor que el tick reportable, no CPU nula. Son valores de una corrida, no percentiles ni una comparación antes/después.

### Interpretación y límites

- Los valores LUFS/true peak son verificables en los WAV sintéticos. Seno puro tiene LRA artificialmente baja y no representa música.
- El ruido rosa amplía el contenido espectral y el segundo caso incluye un salto artificial de ganancia; ambos siguen siendo señales sintéticas, sin transitorios, mezcla o compresión de una canción real.
- “Primer bloque PCM” es spawn→primer byte del pipe FFmpeg sobre WAV local, no tiempo hasta primer audio en voz Discord. No incluye resolución de proveedor, yt-dlp, relay, Opus, gateway, red ni buffer del cliente.
- La CPU cubre únicamente el proceso FFmpeg local y en clips cortos es muy gruesa. En una medición real registrar CPU del shard y procesos FFmpeg por separado durante al menos 60 s y varios canales.
- Este banco no mide cortes; para ello se requiere captura de audio recibido o instrumentación equivalente con marcas de tiempo y detección de huecos.

## Prueba en el servidor actual: lado emisor

`node scripts/discord-volume-probe.js` leyó el token de la configuración existente sin mostrarlo, comprobó que el canal `Tests` estaba vacío y con permisos de conexión/voz, generó WAV sintéticos en una carpeta temporal y los sirvió por HTTP local. Usó el mismo `DisTubeStream` (FFmpeg → PCM → Opus) que DisTube v5, conectado mediante `@discordjs/voice` al servidor real. El JSON íntegro de la corrida del 2026-11-28T19:00:47Z está en `fase1-discord-current.json`. El bot salió y una segunda consulta mostró 0 miembros en `Tests`.

| Señal | Primer PCM desde `stream.spawn()` | Primer frame que leyó el reproductor | Duración del reproductor | Frames | Mayor intervalo entre frames | CPU Node durante la pista | Errores |
|---|---:|---:|---:|---:|---:|---:|---:|
| Quiet | 68,0 ms | 69,4 ms | 4.107 ms | 205 | 44,5 ms | 311 ms | 0 |
| Normal | 97,4 ms | 126,9 ms | 4.120 ms | 205 | 32,6 ms | 172 ms | 0 |
| Loud | 51,9 ms | 77,7 ms | 4.130 ms | 205 | 32,3 ms | 251 ms | 0 |
| Intro silenciosa | 74,3 ms | 96,2 ms | 6.127 ms | 305 | 38,1 ms | 281 ms | 0 |

El RSS de Node terminó entre 72 y 74 MB. FFmpeg reportó 0–16 ms de CPU por pista, resolución insuficiente para comparar carga. Los 205/305 frames incluyen el padding final de Opus y el reproductor avanzó aproximadamente a tiempo real. El mayor intervalo entre lecturas del emisor fue menor de 500 ms; esto **no** descarta cortes en Discord o en un cliente receptor. Los tiempos de primer frame empiezan después de unir voz y omiten resolución de fuente, comando `/play`, red y buffer del receptor: no son TTFA audible.

Intenté además una pasada por `MusicManager` con un enlace directo local para cubrir resolución, relay y cola. DisTube emitió `playSong` a los 2.542 ms y `finish` 242 ms después para un WAV de 4 s; esa corrida no representa una reproducción completa y no se mezcla con la tabla. El probe temporal se retiró y sus datos temporales se borraron. Requiere diagnóstico antes de atribuirlo al bot o al relay.

## Evidencia preexistente revisada

- No hay archivos de música reproducibles en el repositorio. Los 11 WAV encontrados están en `test/fixtures/` y son muestras cortas de voz usadas por pruebas Vosk/wake-word (PCM 16 kHz, mono). Una medición descriptiva con FFmpeg dio duraciones de 1,165–2,850 s, LUFS-I mínimo/mediana/máximo de −26,03/−20,16/−19,14 y true peak de −8,17 a −2,83 dBTP. Son voz/clip corto, no audio que haya pasado por el reproductor, así que no se mezclan con la tabla sintética ni se proponen como muestra musical.
- Revisé de forma agregada los 265 CSV bajo `data/voice-logs/` (13.110 filas). Tienen campos de captura de voz, texto de comandos, estado y latencia de STT; la agregación encuentra 21 comandos `play` y 30 `enqueue`, pero no IDs de pista, fuente, stream, volumen, bytes de audio recibido, hora de inicio del reproductor ni eventos de corte. No sirven para reconstruir TTFA ni LUFS; no se copió texto de consulta ni identificadores al reporte.
- Hay archivos locales bajo `data/history/` y `data/sessions/`, además del `.env` local. No inspeccioné el contenido ni leí secretos porque pueden representar estado de producción; el banco no los necesita.
- `.env.test` y `.env.voice.test` no existen. La plantilla `.env.test.example` corresponde a la prueba manual Rust de recepción de voz. Para la prueba autorizada del servidor actual, el proceso cargó el token desde `.env` por medio de `src/config.js`; el valor no se mostró ni se guardó en los resultados.

## Captura para el operador de prueba

Mantener un CSV por build y entorno. No escribir tokens, nombres de usuario, IDs de guild/canal ni URLs firmadas; usar alias efímeros (`run_id`, `track_alias`, `source_alias`). Para el archivo de captura usar el siguiente encabezado:

```csv
run_id,started_at_utc,commit,ffmpeg_version,host,source_type,track_alias,track_duration_s,source_lufs_i,source_true_peak_dbtp,repeat,play_command_monotonic_ms,first_received_audio_monotonic_ms,ttfa_ms,dropouts_count,dropouts_total_ms,ffmpeg_restarts,playback_errors,cpu_shard_avg_pct,cpu_shard_p95_pct,cpu_ffmpeg_avg_pct,cpu_ffmpeg_p95_pct,rss_shard_mb,concurrent_guilds,network_notes,result
```

Para cada fuente y clase, usar al menos 3 clips autorizados (bajo, normal, alto, intro silenciosa) y 5 repeticiones por clip; el silencio digital queda como control. Medir los originales offline en el FFmpeg de esa build (`ffmpeg -i INPUT -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null -`) y pegar solo los números en CSV. En el servidor/canal Discord no productivo, iniciar captura loopback local y marcar t0 con reloj monotónico al emitir `/play`; t1 es el primer bloque de audio recibido no silencioso. Registrar pausas superiores a 500 ms como huecos solo tras excluir el silencio de origen y el arranque/cierre del clip. Muestrear CPU/RSS del shard y procesos FFmpeg cada segundo; guardar fuentes, duración, concurrencia, errores y descartes. Para YouTube, Spotify y enlace directo, registrar `source_type` según el proveedor solicitado y anotar que Spotify puede resolverse a una fuente de reproducción distinta.

## Protocolo pendiente: Discord de prueba

Repetir en un servidor/canal de prueba autorizado, con una build Node identificada y sin usuarios ajenos. Para cada pista registrar proveedor/tipo, URL o ID seudonimizado, duración, nivel fuente, hora de solicitud, instante de primer audio recibido, pausas/reconexiones/error y CPU/memoria. No guardar credenciales ni audio de terceros.

1. Preparar al menos 3 clips por clase: bajo, normal, alto, silencio inicial y silencioso completo (este último solo para control). Medir archivos de referencia con el mismo FFmpeg: `ffmpeg -i INPUT -af loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json -f null -`. Conservar LUFS-I y dBTP originales.
2. Repetir cada clip al menos 5 veces por fuente aplicable: YouTube, Spotify (su ruta de búsqueda/resolución actual), enlace directo; incluir al menos un stream en vivo si está disponible y autorizado. El silencio y el intro se usan para validar la medición, no para alegar que todo stream reproduce tracks finitos.
3. Marcar t0 al emitir `/play` desde el cliente de prueba y t1 al primer audio recibido en una captura loopback local. TTFA=t1−t0. Usar reloj monotónico en la herramienta de captura y repetir en condiciones de red anotadas.
4. Detectar cortes como huecos de audio recibido >500 ms excluyendo silencio esperado del contenido y los buffers inicial/final; registrar número y duración por pista. Correlacionar con logs de DisTube/FFmpeg y reconexiones del relay.
5. Muestrear CPU del shard Node y del proceso FFmpeg cada segundo, además de RSS; guardar carga concurrente, número de guilds/canales y versión de FFmpeg. Calcular p50/p95 TTFA y CPU media/p95 por cohorte. Publicar resultados con fecha, commit, configuración y descartes.

## Criterios propuestos para aceptar fase 2

Antes de integrar el normalizador, comparar en entorno de prueba contra esta línea base real (la sintética solo valida el método): (a) mediana LUFS-I de salida de clips finitos dentro de ±1 LU del objetivo aprobado y true peak ≤−1,0 dBTP; (b) no clipping y silencio digital permanece en silencio; (c) p95 TTFA no empeora más que el menor de 250 ms o 10% contra el control pareado; (d) tasa de cortes no aumenta más de 1 punto porcentual y no hay cortes nuevos reproducibles; (e) CPU p95 por reproducción sube como máximo 10% en reproducción en tiempo real, sin crecimiento sostenido de memoria; (f) comportamiento de streams en vivo queda explícitamente medido y no se bloquea el inicio esperando análisis completo. Revisar umbrales con datos de fase 1 real antes de convertirlos en gate.

## Cómo completar mediciones reales

1. Disponer de token/canal de pruebas y archivos autorizados; configurar secretos localmente sin agregarlos al repositorio.
2. Desplegar la build Node de referencia identificada en el reporte y mantener sin cambios filtros, volumen, fuentes y host durante el control.
3. Seguir el protocolo anterior y guardar un CSV por ejecución (cohorte, repetición, LUFS-I, dBTP, TTFA, huecos/cortes, CPU/RSS, fecha, resultado/error).
4. Agregar p50/p95 por tipo de fuente y cohorte, anotar condiciones fallidas, y actualizar esta evidencia antes de decidir fase 2. No usar producción para completar la muestra.

## Verificación del repositorio (2026-11-28)

| Gate | Resultado |
|---|---|
| `npm run check` | Pasa: OK, 182 archivos después del probe Discord. |
| `npm run lint` | Pasa. |
| `npm run typecheck` | Pasa. |
| `npm test` | 208 pasan, 20 fallan, 7 omitidas (235 total). 19 fallos son pruebas API/relay que usan HTTP en `127.0.0.1`; un `fetch` loopback mínimo en el sandbox falla con `EACCES`, lo que identifica una restricción de red del entorno. El fallo restante es una expectativa preexistente de `--buffer-size 16M` en `test/ytdlp.test.js`, mientras el árbol de trabajo ya tiene esa opción retirada de `src/music/ytdlp.js`. No se modificó ese archivo protegido ni se atribuyen estos fallos al banco. |

La prueba completa había sido ejecutada durante la fase anterior; no la repetí al añadir el probe Discord, de acuerdo con la indicación de probar en el servidor actual. En la inspección se comprobó que los 13 casos API y 6 de relay que fallaron necesitan sockets loopback; un servidor/fetch de loopback mínimo en este sandbox devuelve `EACCES`. El test restante exige `--buffer-size 16M`, opción retirada en el `src/music/ytdlp.js` ya modificado antes de esta tarea; ese fallo no viene de estos artefactos y el módulo está preservado por las instrucciones del repo. `npm run check`, `npm run lint` y `npm run typecheck` pasan después de añadir el probe.

## Estado de cierre de fase 1

La línea base del emisor ahora incluye una conexión real al servidor actual. Actualización del 2026-11-29: la [fase 8](fase8-receptor-discord.md) añadió captura PCM desde un segundo bot en Discord para cinco parejas control/candidato. Siguen pendientes la salida audible de un cliente, TTFA desde `/play`, repeticiones para p50/p95, Spotify, directo continuo y CPU bajo carga. La captura del segundo bot no sustituye el loopback de un cliente humano.
