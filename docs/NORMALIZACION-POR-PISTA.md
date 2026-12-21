# Normalización musical por pista

Con `PLAYBACK_LEVELING=true`, el bot intenta medir la canción completa antes de reproducir el primer bloque. Calcula una sola ganancia hacia −16 LUFS y la usa en ambos canales durante toda la pista. El aumento máximo es 8×. El nivel manual de DisTube se aplica después. Desactivar la opción y reiniciar el servicio omite tanto el análisis como el limitador musical.

## Qué se conserva

- Se mide el PCM de FFmpeg a 48 kHz y 16 bits estéreo, con ponderación K, ventanas de 400 ms cada 100 ms y umbrales de −70 LUFS y −10 LU respecto de la media inicial. La ponderación se usa solo para medir.
- El multiplicador queda fijado antes de la primera muestra. El único ajuste local es la protección frente a picos de muestra, con 10 ms de anticipación y un techo aproximado de −3,22 dBFS antes de Opus. Puede reducir transitorios. El pico real tras codificación y la sonoridad final dependen del material.
- El recorte opcional de silencio inicial y los efectos de los clips son independientes. El monitor de Desktop informa si se aplicó la nivelación. Sus lecturas de pico y RMS corresponden al inicio del audio original.

## Inicio, recursos y excepciones

La primera reproducción puede tardar más. Se reutiliza la decodificación del reproductor y se guarda el audio temporalmente en el equipo del bot. Son unos 11,52 MB por minuto. Al terminar la lectura o cancelar la pista se cierra el archivo y se solicita su eliminación. Si el proceso termina de forma abrupta pueden quedar archivos `ignite-pcm-*` en la carpeta temporal.

- Para YouTube sin filtros, incluidas las pistas de Spotify resueltas a YouTube, se conserva solo la ganancia en memoria durante unas seis horas, con un máximo de 1000 entradas. Los saltos dentro de la pista reutilizan la decisión tomada.
- El presupuesto de análisis es de 12 segundos desde el primer bloque PCM. Si se agota, se reproduce el contenido acumulado y el resto a ganancia unitaria con protección de picos. Una medición completada después puede servir en otra reproducción de YouTube, sin cambiar la actual.
- Los directos identificados y las pistas de más de 30 minutos pasan directamente al limitador. Se limita el almacenamiento temporal a 768 MiB por proceso. Ante falta de espacio, medición incompleta o un salto sin medición previa se mantiene la ganancia unitaria. No se estima el nivel de la canción a partir de una introducción.

## Comprobaciones locales

- `node --test test/track-gain.test.js test/playback-leveling.test.js` comprueba el multiplicador muestra a muestra, los saltos, las esperas, la caché, la protección de picos y el volumen manual.
- `node scripts/leveling-check.js` compara entrada, salida y un ciclo local de codificación y decodificación Opus. FFmpeg loudnorm se usa como medidor independiente. Las dos grabaciones musicales requieren las muestras de la fase 9. Para las señales sintéticas basta con `node scripts/leveling-check.js dynamic quiet normal loud intro pink silence`.
- `node scripts/verify-advanced-playback.js` comprueba la integración de DisTube y el recorte de entrada mediante HTTP local.

En el banco local, el piano pasó de −22,14 a −16,20 LUFS y mantuvo 4,6 LU de rango. El violín pasó de −13,41 a −16,06 LUFS y mantuvo 2,9 LU. El ruido con cambio de intensidad pasó de 18,4 a 18,5 LU de rango. Estas mediciones son posteriores al ciclo local de Opus.

La [prueba de ganancia por pista en Discord](evidencia/ganancia-por-pista-discord.md) compara siete fuentes con y sin ajuste mediante un segundo bot. Las capturas anteriores a esta serie usaban la implementación anterior.
