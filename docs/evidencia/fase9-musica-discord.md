# Fase 9: música completa recibida en Discord

Fecha local: 2026-11-30. Se usaron el servidor actual y el canal `Tests`, autorizados por el usuario, con el bot oficial Node como emisor y la aplicación de pruebas F7 como receptor temporal. La bandera `EXPERIMENTAL_PLAYBACK_LEVELING` permanece apagada por defecto. El banco activó el mismo filtro experimental solo en las pasadas candidatas. No se envió ningún mensaje ni se arrancó el servicio de producción.

## Material y método

Se descargaron a `data/volume-sources/` dos grabaciones de [Wikimedia Commons](https://commons.wikimedia.org/), directorio ignorado por Git: [Jazz Violin Solo, VWD, dominio público](https://commons.wikimedia.org/wiki/File:00_Jazz_Violin_Solo.ogg) (30 s) y [Brahms, Waltz Op. 39 n.º 10, CC BY-SA 2.0](https://commons.wikimedia.org/wiki/File:Brahms-waltz10.ogg) (31,87 s; atribución y licencia en la página del archivo). Los SHA-256 de los archivos exactos están en [fase9-musica-discord.json](fase9-musica-discord.json). Los fragmentos para escucha son derivados locales de esas grabaciones y no se incluyeron en Git.

Cada pieza se reprodujo cinco veces sin filtro y cinco con el candidato, siempre en parejas control → candidato. `DisTubeStream` leyó el Ogg desde HTTP local a través del relay; FFmpeg codificó Opus y el segundo bot decodificó la voz recibida a WAV. La ventana de captura de 36 s tras el primer paquete cubrió la pieza completa. FFmpeg `loudnorm` analizó después el WAV, sin normalizarlo. Los archivos crudos y telemetrías están en `data/volume-captures/`, ignorado por Git. El resumen usa percentiles por rango más cercano; con cinco muestras, p95 es el valor máximo observado.

| Pieza | LUFS-I mediana control → candidato | dBTP máximo candidato | LRA mediana control → candidato | Primer paquete p95 control → candidato | CPU FFmpeg p95 control → candidato | Huecos >500 ms |
|---|---:|---:|---:|---:|---:|---:|
| Violín jazz | −13,43 → −14,55 | −2,00 | 3,10 → 1,90 LU | 231 → 232 ms | 109 → 187 ms | 0 → 0 |
| Vals de piano | −22,12 → −14,72 | −3,97 | 4,60 → 1,80 LU | 190 → 240 ms | 172 → 219 ms | 0 → 0 |

Los cinco valores candidatos de violín quedaron entre −14,57 y −14,54 LUFS; los cinco de piano fueron −14,72. La duración mínima recibida fue 30,00 s y 31,86 s, respectivamente. No hubo errores de decodificación. El p95 de CPU de Node del emisor fue 1.156 → 1.204 ms en violín y 1.156 → 1.234 ms en piano; es CPU acumulada durante la pieza, no muestreo por segundo. FFmpeg reportó CPU acumulada mediante `-benchmark`; los incrementos relativos observados son aproximadamente 72% y 27%, pero las cifras absolutas son pequeñas y no constituyen aún una prueba de carga concurrente.

## Decisión frente a los criterios propuestos

El candidato **no supera el criterio de −16 ±1 LU**: las medianas recibidas quedan 1,45 LU y 1,28 LU por encima del objetivo. El true peak de ambos candidatos queda por debajo de −1 dBTP y no se detectaron huecos >500 ms. En piano, el p95 del primer paquete aumentó 50 ms (26% respecto al control), frente al límite propuesto del menor de 250 ms o 10%. Este tiempo empieza al crear `DisTubeStream`; no es TTFA desde `/play` ni tiempo hasta sonido audible. La LRA del piano se redujo 2,80 LU; requiere escucha antes de juzgar si produce bombeo o pérdida de expresividad.

La opción experimental debe seguir desactivada. Repetir estas mismas pistas con el filtro actual no resolverá la desviación consistente de LUFS. El siguiente cambio técnico debe revisar el algoritmo de nivelación para material musical y volver a medirlo contra esta base; después conviene probar la ruta completa de `MusicManager` y carga concurrente. No se hizo una prueba de Spotify ni de directo continuo.

## Escucha y límites

Se guardaron fragmentos de 10 s para comparación humana: `data/volume-captures/violin-control-listen.mp3`, `violin-candidate-listen.mp3`, `piano-control-listen.mp3` y `piano-candidate-listen.mp3`. Este equipo no expone un dispositivo de entrada o loopback de audio a FFmpeg, y la herramienta de análisis no admite audio como entrada perceptual; por tanto no se afirma haber escuchado la salida de un cliente. La captura sí prueba el PCM recibido por otro bot en Discord. Las pasadas siguen usando el banco `DisTubeStream` con relay, no un comando real `/play`; la fase 3 ya verificó la instalación del filtro en `MusicManager` con una fuente sintética.

Para repetir con las dos aplicaciones y el canal libre:

```powershell
foreach ($caseName in @('music_violin','music_piano')) {
    foreach ($rep in 1..5) {
        node scripts/volume-paired-benchmark.js $caseName $rep
    }
}
node scripts/volume-music-summary.js
```

El banco usa el `.env` del bot oficial y `VOLUME_CAPTURE_BOT_TOKEN` para el receptor. Para reutilizar un archivo privado, indicar su ruta en `BENCH_TOKENS_FILE` y el nombre de la variable del receptor en `BENCH_TOKEN_KEY`. Nunca se imprimen los tokens. Para medir el tiempo hasta el primer audio audible se necesita un cliente de Discord con captura de salida. Para medir CPU bajo carga se necesita muestrear el shard y FFmpeg cada segundo durante sesiones concurrentes.

## Verificación

`npm run check` pasó (190 archivos), `npm run lint` pasó y `npm run typecheck` pasó. `npm test` terminó con 208 pruebas aprobadas, 7 omitidas y 20 fallidas: 19 pruebas HTTP/relay no pueden usar loopback en el sandbox, y la aserción preexistente de `test/ytdlp.test.js` espera un argumento antiguo de `baseArgs`. Los scripts de este banco no intervienen en esos fallos. `git diff --check` no encontró errores de espacios; solo avisos de conversión LF/CRLF en archivos previamente modificados.
