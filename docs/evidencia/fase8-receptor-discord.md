# Fase 8: comparación desde un receptor de voz en Discord

Fecha local: 2026-11-29. Commit base `28e4eda` con cambios de trabajo sin confirmar; Node v22.18.0 y FFmpeg 6.1.1. Se usó el servidor actual y el canal de voz `Tests`, por autorización del usuario. El bot oficial Node/CommonJS envió audio mediante `DisTubeStream`, FFmpeg, Opus y el relay local; la aplicación de pruebas de F7 entró como segundo bot y recibió los paquetes de voz. Se conectaron procesos temporales, sin arrancar el servicio completo ni enviar mensajes. Los tokens permanecieron en archivos locales ignorados por Git y no se copiaron a esta evidencia.

## Método

El emisor reprodujo control y candidato en ese orden. El candidato usa el filtro experimental `dynaudnorm,alimiter`; la bandera de producción continúa apagada por defecto. El receptor decodificó Opus a PCM estéreo de 48 kHz y guardó WAV y telemetría en `data/volume-captures/` (ignorado por Git). FFmpeg `loudnorm` se usó **solo como analizador** del PCM recibido. El reloj del mismo equipo marcó el inicio de `DisTubeStream` y el primer paquete recibido. La ventana de captura es de 9 s tras el primer paquete, excepto la señal baja, capturada durante 12 s tras `READY`; su audio completo de 4,06 s sí quedó registrado.

El primer intento, dentro del sandbox sin DNS, terminó con `ENOTFOUND` antes de entrar a Discord. Al ejecutar con acceso de red autorizado, las cinco parejas terminaron. Una primera captura del candidato alto se truncó a 2,88 s porque la ventana empezaba antes de que el emisor iniciara; se descartó y se repitió tras corregir el temporizador. Los resultados siguientes corresponden a la repetición completa.

| Caso | LUFS-I control → candidato | dBTP candidato | Primer paquete control → candidato | PCM recibido control → candidato | Paquetes control → candidato | Huecos >500 ms |
|---|---:|---:|---:|---:|---:|---:|
| Bajo, seno local | −33,10 → −16,43 | −16,18 | 195 → 187 ms | 4,06 → 4,06 s | 203 → 203 | 0 → 0 |
| Normal, seno local | −19,10 → −16,01 | −15,77 | 190 → 193 ms | 4,06 → 4,06 s | 203 → 203 | 0 → 0 |
| Alto, seno local | −9,12 → −16,00 | −15,77 | 215 → 192 ms | 4,02 → 4,08 s | 201 → 204 | 0 → 0 |
| Inicio con 2 s de silencio, seno local | −19,20 → −16,14 | −15,77 | 182 → 264 ms | 6,08 → 6,02 s | 304 → 301 | 0 → 0 |
| YouTube público corto, primeros 9 s | −23,43 → −15,54 | −2,45 | 260 → 253 ms | 9,00 → 9,00 s | 450 → 450 | 0 → 0 |

No hubo errores de decodificación ni errores del emisor en estas pasadas. El intervalo máximo entre paquetes fue 44–64 ms para los tonos, salvo 239 ms en el control de YouTube; ninguno superó 500 ms. Los JSON con las cifras exactas, tiempos de captura, duración del emisor y CPU de Node están en [fase8-receptor-discord.json](fase8-receptor-discord.json). El dato de CPU de FFmpeg de estas pistas cortas tiene resolución insuficiente: varios valores son 0 ms y no equivalen a CPU nula.

## Alcance y límites

Estas son **mediciones reales de recepción de voz de Discord**, pero no de salida audible de un cliente de escritorio. El tiempo indicado termina en el primer paquete Opus, incluso si el contenido inicial es silencio; tampoco incluye la solicitud `/play`, la resolución de la fuente o el buffer de reproducción del cliente. En YouTube se midieron solo los primeros 9 s recibidos de un video de unos 19 s. Las señales senoidales no representan la dinámica de una canción. Una pareja por caso no permite calcular p95 ni atribuir diferencias de decenas de milisegundos al filtro. El análisis de `loudnorm` en un fragmento no garantiza el LUFS de la pista completa ni la calidad perceptual. La caída de LRA de 3,70 a 0,40 LU en el fragmento de YouTube exige escucha crítica con contenido musical.

No se probó Spotify porque sus credenciales no están configuradas, ni directo continuo, concurrencia, filtros de usuario o escucha desde cliente humano. Tampoco se midió CPU del shard y FFmpeg durante sesiones largas. La prueba del emisor usa `DisTubeStream` directamente, con el mismo filtro y relay, pero no pasa por un comando `/play` del `MusicManager` completo.

## Repetición

Con el bot oficial configurado en `.env` y un segundo bot autorizado en `Tests`, usar `VOLUME_CAPTURE_BOT_TOKEN` para el receptor. También se puede indicar un archivo privado con `BENCH_TOKENS_FILE` y el nombre de su variable con `BENCH_TOKEN_KEY`. El script verifica que el token corresponda a otra aplicación. Evitar imprimir o copiar credenciales. Ejecutar desde la raíz con el canal libre.

```powershell
node scripts/volume-paired-benchmark.js quiet
node scripts/volume-paired-benchmark.js normal
node scripts/volume-paired-benchmark.js loud
node scripts/volume-paired-benchmark.js leading_silence
node scripts/volume-paired-benchmark.js youtube
```

Cada comando genera WAV, telemetría del receptor, JSON del emisor y comparación en `data/volume-captures/`. Para medir p95, repetir cada caso al menos cinco veces guardando los artefactos con un identificador por ejecución; el orquestador actual sobrescribe el caso anterior. Registrar además varias pistas musicales autorizadas, un stream continuo y carga concurrente con CPU/RSS por segundo. Para TTFA audible hace falta capturar el cliente de Discord con loopback de audio y marcar la solicitud `/play` y el primer sonido no silencioso.

## Verificación del repositorio

`npm run check` pasó (189 archivos), `npm run lint` pasó y `npm run typecheck` pasó. `npm test`: 208 pasaron, 7 se omitieron y 20 fallaron; 19 son pruebas HTTP que no pueden abrir/usar loopback en el sandbox y una aserción preexistente de `test/ytdlp.test.js` espera un argumento antiguo de `baseArgs`. Los scripts nuevos no participan en esos fallos. `git diff --check` no encontró errores de espacios; Git avisó sobre conversiones LF/CRLF de archivos ya modificados en el árbol.

Actualización: la [fase 9](fase9-musica-discord.md) midió dos piezas musicales completas en cinco parejas cada una. Ambos resultados candidatos quedaron por encima del margen de −16 ±1 LU.
