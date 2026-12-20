# Estadísticas e Ignite Wrapped · fase 7

El panel consulta `GET /api/v1/guilds/{guildId}/stats` mediante su proxy autenticado. La sesión de Supabase aporta la identidad de Discord. El servicio exige el encabezado verificado del proxy y comprueba la pertenencia al servidor en Discord. En una escritura, el actor debe coincidir. No se admite consultar a otro usuario por parámetro.

## Qué cuenta cada vista

- `scope=guild` incluye todas las pistas iniciadas, también la reproducción automática. El ranking agrupa por solicitante y muestra solo el nombre que quedó en el historial.
- `scope=requests` limita los datos a las solicitudes del usuario verificado que llegaron a reproducirse. Los registros antiguos con usuario pero sin tipo se incluyen como históricos y se señalan. No demuestran presencia.
- `scope=presence` usa únicamente el registro privado del usuario. No comparte nombres ni eventos de presencia con la vista del servidor.
- `period` acepta un año, un mes en formato AAAA-MM o `all`. Las fechas se agrupan según la zona IANA `tz` del navegador, por inicio del tema. El periodo anterior es el mes o año natural completo, incluso cuando el actual está en curso. El mapa empieza en lunes. Las exclusiones del historial conservan su fecha original.
- Los minutos proceden de `emitted_ms`. No se usa la duración del vídeo ni el tiempo de audiencia agregado como tiempo personal. Un dato ausente no equivale a cero. Los datos del tema en curso pueden cambiar al cerrarse.
- Los artistas corresponden al nombre del artista o canal disponible. Los géneros son estimaciones por coincidencia textual en el título, como máximo una por reproducción. La interfaz indica la cobertura. No se enriquecen los datos mediante servicios externos.

## Fuentes y límites

El servicio consulta `song_plays` en páginas de 500, con orden por fecha e identificador y hasta 10.000 filas recientes por servidor. Complementa por identificador con el historial local. Mantiene hasta ocho consultas durante 30 segundos. Sin Supabase o si falla la consulta, devuelve el historial local de hasta 500 filas marcado como parcial. No se requiere migración adicional.

## Consentimiento

`PUT /api/v1/guilds/{guildId}/stats` con `{"enabled":true}` habilita el registro individual para esa cuenta y servidor a partir de la activación. Está desactivado por defecto. Se contabilizan incrementos del reproductor al estar en el mismo canal de voz sin ensordecimiento. No se graba audio ni se verifica si la persona realmente escucha. Bots y usuarios en modo de desarrollo quedan excluidos.

Al finalizar cada tema, el servicio guarda hasta 10.000 entradas por cuenta y servidor en `DATA_DIR/listening`. Cada archivo local contiene un identificador de consentimiento, identificadores y metadatos del tema, fecha y tiempo medido. El administrador del equipo puede acceder al almacenamiento. Proteger la carpeta y sus copias de seguridad. No se sincroniza entre equipos ni se sube a Supabase.

`{"enabled":false}` revoca el consentimiento y elimina el archivo activo. Una nueva activación cambia el identificador de consentimiento para impedir que vuelva una medición anterior. No borra solicitudes del historial común ni posibles copias externas.

## Validación manual en un servidor de prueba

1. Comprobar que la presencia empieza inactiva y que otra cuenta no ve las mediciones personales.
2. Activarla a mitad de un tema. Probar una pausa, ensordecimiento y salida del canal. Terminar la pista y contrastar los minutos con los intervalos emitidos en el canal.
3. Desactivar durante otro tema, reactivar y comprobar que no reaparecen las entradas eliminadas.
4. Comparar un mes y el año con las filas del servidor en la misma zona horaria. Probar el cambio de año y el modo sin Supabase.
