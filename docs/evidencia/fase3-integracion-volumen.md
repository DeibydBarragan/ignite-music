# Fase 3: integración real de la opción experimental

Fecha: 2026-11-28. Servidor actual, canal `Tests` vacío, autorización del usuario. Bot Node/CommonJS con `MusicManager`, `RelayedDirectLinkPlugin`, yt-dlp, relay, DisTube, FFmpeg, Opus y conexión de voz real. Solo se reprodujo una señal sintética local; no se enviaron mensajes ni se usó contenido de producción. La opción sigue apagada por defecto.

## Método y resultados válidos

Se sirvió un MP3 sintético de 4 s y 64.941 bytes por HTTP en `127.0.0.1` desde un proceso temporal. El bot resolvió el enlace por DirectLink, descargó por yt-dlp/relay y reprodujo por DisTube. El estado local y Supabase se aislaron/desactivaron para el probe. Se instrumentó la lectura de frames del `AudioResource` del reproductor y los eventos `playSong`/`finish`.

| Modo | `playSong` desde solicitud | `finish` desde solicitud | Diferencia | Frames leídos | Errores | Filtro en FFmpeg |
|---|---:|---:|---:|---:|---:|---|
| Control sin nivelador | 1.975 ms | 6.133 ms | 4.158 ms | 205 | 0 | No |
| Candidato experimental | 2.660 ms | 6.815 ms | 4.155 ms | 205 | 0 | Sí |

El servidor local recibió dos solicitudes GET por pasada (consulta del extractor y descarga). El resultado del candidato está en `fase3-manager-candidate.json`. La diferencia entre los dos tiempos de `playSong` no permite inferir regresión de inicio: son una sola pasada cada una y contienen la unión de voz, resolución del enlace y variación de red. Desde `playSong` hasta el primer frame se observaron ~60 ms en el control y ~62 ms con el candidato. Estos son tiempos del emisor, no TTFA audible del receptor.

## Hallazgo de formato directo

La misma ruta con un WAV sintético de 4 s produjo solo 5 frames contados y `finish` ~232 ms después de `playSong`, sin error de DisTube. El servidor registró dos solicitudes GET, pero este probe no midió los bytes efectivamente enviados. Al sustituirlo por MP3, la duración y el número de frames fueron correctos. El resultado WAV queda como anomalía reproducible de este probe y no se atribuye todavía al nivelador; apareció con la bandera apagada. Merece diagnóstico separado antes de afirmar soporte de enlaces WAV directos.

## Limpieza y límites

Se detuvieron únicamente los procesos de probe creados durante esta fase. No quedaron carpetas temporales del probe y una consulta posterior confirmó el canal `Tests` vacío. El runner exploratorio de `MusicManager` se retiró porque, aunque entregaba resultados, dejaba recursos activos después de la reproducción; no se incorpora como herramienta permanente.

La fase 3 no habilita el nivelador: la fase 2 mostró que la señal de ruido rosa y la señal dinámica quedan a −17,52/−18,51 LUFS frente al objetivo de −16, y no hay captura del audio recibido. Faltan repeticiones, fuentes YouTube/Spotify, carga concurrente, directo en vivo, TTFA audible, huecos y CPU comparable antes de aceptar una activación general.
