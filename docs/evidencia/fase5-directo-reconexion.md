# Fase 5: evaluación de `-seekable 0` para directo y reconexión

Fecha: 2026-11-28. Se comparó el relay local con WAV y MP3 finitos, `-ss 0`/`-ss 1`, y se intentó una fuente MP3 sin `Content-Length` enviada en fragmentos. No se cambió la configuración FFmpeg del bot.

## Resultado finito reproducible

`node scripts/relay-format-diagnostic.js` mide yt-dlp → relay → FFmpeg. WAV con `-seekable 0` entregó 768.000 bytes PCM desde el inicio y 576.000 al comenzar en el segundo 1; por defecto entregó 0 en ambos casos. MP3 entregó 768.000/576.000 bytes por defecto y 769.724/577.724 con `-seekable 0`. Los 1.724 bytes adicionales equivalen a ~9 ms de PCM estéreo de 48 kHz y requieren evaluación si se aceptara el cambio global.

## Intento de fuente fragmentada

Una fuente HTTP local sin tamaño declarado envió un MP3 por bloques. yt-dlp tardó unos 6 s en llenar su primer búfer de 65.536 bytes antes de que FFmpeg empezara; por tanto, medir el primer PCM después de `warm()` habría excluido una espera decisiva. Un intento posterior de repetir bytes del MP3 para prolongar el flujo produjo errores de cabecera MP3 en el punto de unión. El script exploratorio se retiró porque no modelaba un stream válido. No hay medición defendible de directo continuo ni de reconexión a mitad de fuente.

## Fuente MP3 continua válida

Se agregó `node scripts/relay-stream-diagnostic.js`: genera un MP3 válido de 12 s, lo envía por HTTP en bloques de 2.048 bytes cada 60 ms sin `Content-Length` y mide yt-dlp → relay → FFmpeg. En una corrida, ambos modos salieron con código 0 y produjeron ~2,304 MB PCM. Sin `-seekable 0`, `warm()` tardó 5.005 ms, el primer PCM después de `warm()` salió a 31 ms y el mayor intervalo entre bloques PCM fue 1.877 ms. Con `-seekable 0`, fueron 6.022 ms, 29 ms y 890 ms. Las diferencias de una pasada son demasiado variables para atribuirlas a `-seekable`; el propio búfer de yt-dlp domina el arranque. Son huecos entre lecturas del pipe, no cortes audibles en Discord.

Se intentó cortar el HTTP de origen por temporizador, pero la respuesta se cerró antes de que se disparara el temporizador. No hubo un corte efectivo ni una reconexión medible. El mecanismo de corte se retiró del script para que el banco solo mida lo que sí reproduce. La recuperación sigue sin validarse.

## Decisión

`-seekable 0` no se aplicó globalmente en `src/music/manager.js`: sus argumentos de entrada se comparten entre enlaces directos, YouTube, Spotify y fuentes en vivo. El diagnóstico finito confirma la causa del WAV, pero no demuestra seguridad para directo ni reconexión. El nivelador experimental permanece apagado por defecto y la fase de volumen aún requiere captura del cliente receptor para LUFS, true peak, TTFA audible y cortes.

El siguiente paso concreto es construir un servidor de prueba que mantenga la respuesta abierta y demuestre mediante un contador que el corte ocurrió mientras yt-dlp descargaba, además de ofrecer reanudación con Range. Medir bytes PCM, instante de primer audio, huecos y errores con ambos modos de FFmpeg antes de cambiar la configuración compartida. El servidor Discord actual tampoco proporciona un cliente receptor capturando audio.
