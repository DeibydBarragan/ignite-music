# Fase 10 · Reproducción avanzada

## Funcionamiento

- Cada cuatro segundos, el servicio compara el tiempo de audio emitido por el recurso de Discord. Tras 20 segundos sin avance registra si FFmpeg dejó de producir bytes. Un silencio con tramas de audio cuenta como progreso. Cambiar de recurso, pausar y perder la conexión de voz reinician la espera. DisTube conserva el control de las reconexiones y las salidas voluntarias.
- Si se bloquea la reproducción, se intenta renovar la fuente y reanudar dos segundos antes del corte. En directo se vuelve al punto en vivo. Si falla, para fuentes de YouTube se permite una alternativa con otro ID, el mismo título y artista normalizados y hasta tres segundos de diferencia. Se excluyen directos y resultados marcados con restricción de edad. Cada búsqueda de una fuente tiene un límite de espera de 35 segundos. El extractor y el relay conservan sus propios tiempos de cierre.
- El servicio comprueba la cola, pista, recurso y posición de nuevo bajo el bloqueo del servidor. Si agotó los intentos avisa en el canal de texto y pasa a la siguiente canción o detiene la cola vacía. El final prematuro que ya notificó DisTube sigue una ruta distinta, con un solo reintento y limpieza de la URL en caché. Los errores terminales que DisTube ya retiró de la cola siguen su flujo normal de avance.
- En los últimos 45 segundos se preparan metadatos de la siguiente fuente con prioridad baja. Se cancela al cambiar de pista o de orden, pausar, repetir una pista o cerrar la cola. Se descartan enlaces en caché con 30 segundos o menos de validez. Un 403 o 410 de un enlace guardado permite una nueva extracción.
- Con autoplay activo y una sola pista en cola se comparte la consulta de relacionadas con DisTube. Se ordena al consumirla, excluyendo las canciones en cola y las ya reproducidas en esa sesión. Los empates conservan el orden del proveedor.

## Señales del autoplay

Se evalúan hasta 200 registros recientes del servidor, omitiendo las fechas excluidas. Terminar canciones, repetirlas y escuchar al mismo artista con frecuencia suman puntos. Los saltos antes de un cuarto de la duración o 30 segundos, lo que ocurra primero, restan puntos. También se penalizan las últimas diez reproducciones y el mismo artista consecutivo.

Los favoritos confirmados desde Discord y los saltos por votación se agregan por servidor y canción en memoria. La caché tiene hasta 2000 entradas y una vigencia aproximada de seis horas desde la última modificación. Se pierde al reiniciar y no consulta las bibliotecas privadas del panel. Los pesos se pueden inspeccionar en `score` en `src/music/smart-autoplay.js`.

## Omisión experimental de silencios

Valores predeterminados en el entorno del servicio

```dotenv
EXPERIMENTAL_SKIP_INTRO=false
INTRO_MIN_SECONDS=2
INTRO_MAX_SECONDS=10
INTRO_PROTECT_SOFT=true
```

Los tiempos son enteros de 1 a 10 segundos. Si el mínimo supera el máximo se omite el procesamiento. El detector analiza bloques PCM de 10 ms antes de normalizar y aplicar el volumen. Conserva 80 ms antes del ataque. Con la protección activa, cualquier muestra de magnitud superior a 6 en PCM de 16 bits termina el recorte. Sin ella, el umbral sube a 65. Solo opera al inicio de pistas con duración conocida superior al mínimo. Quedan fuera los directos y las reanudaciones en posiciones distintas de cero.

## Comprobación local

```powershell
node --test test/advanced-playback.test.js
node scripts/verify-advanced-playback.js
```

El segundo comando usa FFmpeg local y un servidor temporal en loopback. Genera tres segundos de silencio y un tono de 440 Hz de un segundo. En Windows se verificaron 4000 ms emitidos con el recorte desactivado y 1080 ms con el recorte activo, con normalización en ambos casos. Los 2920 ms recortados se contabilizaron en la posición. Estas métricas corresponden al emisor local.

## Validación pendiente en Discord

1. Usar un canal de pruebas libre con receptor independiente. Repetir la muestra con recorte activo e inactivo y comprobar el primer ataque, la posición y el volumen.
2. Comparar los intervalos entre dos canciones de YouTube y una de Spotify. Reordenar, pausar y saltar durante la preparación. Verificar que suene solo la pista seleccionada.
3. Interrumpir una fuente de prueba controlada. Verificar el límite de intentos, el aviso y la posición de reanudación. Probar una desconexión temporal de voz y una salida voluntaria por separado.
4. Activar autoplay y comprobar el orden tras un favorito y un salto votado. Repetir en otro servidor para verificar el aislamiento.
5. Mantener el recorte desactivado por defecto hasta comprobar música suave, directos y pistas con silencios internos con el receptor.
