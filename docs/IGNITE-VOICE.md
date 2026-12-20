# Fase 12 · Ignite Voice y DJ

## En el panel

Abre **Comandos de voz** con un servidor seleccionado. El indicador muestra cuándo el bot espera la palabra de activación, escucha audio, procesa la solicitud, ejecuta un comando o detecta un error. Si el módulo está pausado, el servicio no responde o el receptor está desconectado, el panel lo indica por separado. Usa la palabra configurada en el servidor en lugar de «Ignite» si la cambiaste.

| Solicitud | Resultado |
| --- | --- |
| Ignite, ¿qué canción está sonando? | Lee el título de la pista actual. |
| Ignite, ¿quién canta esto? | Lee el artista disponible en los metadatos. Puede ser el nombre del canal. |
| Ignite, ¿quién pidió esta canción? | Indica el solicitante o la selección automática. |
| Ignite, ¿cuánto falta para que termine? | Calcula el tiempo restante. En un directo sin duración indica que desconoce el dato. |
| Ignite, inicia una radio de Aventura | Busca el artista y añade temas relacionados. |
| Ignite, pon música parecida a esta canción | Toma como referencia el vídeo de YouTube que suena. |
| Ignite, crea una radio de mis favoritos | Usa como referencias hasta tres favoritos de YouTube de quien habla. |
| Ignite, inicia una radio de mi playlist de fiesta | Busca «Fiesta» tanto en el editor como en las listas externas y toma hasta tres referencias de YouTube. |
| Ignite, quiero una hora de bachata, comienza con Aventura, evita repetir canciones de ayer y termina con algo más tranquilo | Prepara una sesión con un inicio, duración y cierre aproximados. |

El bot usa la transcripción existente y reglas en español. Las preguntas se responden con Ignite Sound, incluso si se desactivan las confirmaciones de acciones. Las respuestas configurables de los nuevos comandos usan la variable `{answer}`. El receptor acepta intervenciones de hasta 18 segundos. Se mantienen el filtro de hablantes y la detección de la palabra de activación.

## Criterios de selección y límites

- La radio añade entre 2 y 8 pistas al final de la cola. No habilita reproducción automática ni sustituye lo que suena.
- El DJ acepta duraciones de 10 a 120 minutos en cifras, «media hora», «una hora» o «dos horas». Puede combinar «empieza con», «evita repetir canciones de ayer» y «termina con algo más tranquilo». El objetivo admite una desviación máxima del 10 % y hasta 36 pistas. El cierre se busca por texto, sin analizar el tempo.
- Usa el historial local del servidor (hasta 500 registros, con las exclusiones configuradas) y pondera favoritos, escuchas completas, saltos y repeticiones. «Ayer» se calcula por día UTC. La biblioteca requiere Supabase. Se consultan los 100 favoritos o listas externas más recientes de la cuenta. Para listas del editor se verifica el vínculo de Discord con el propietario en Supabase Auth antes de leer las canciones. Se descarta la petición si dos listas propias tienen el mismo nombre normalizado o si el filtro inicial del editor supera 20 coincidencias. Los temas de Spotify sin referencia de YouTube no sirven de semilla de voz.
- Solo se aceptan candidatos de YouTube de 1 a 12 minutos, sin directos ni contenido restringido. Los identificadores de vídeo no se repiten en la selección ni en la cola. Dos resoluciones simultáneas como máximo comprueban disponibilidad de audio. Al superar 90 segundos se descarta el resultado. La disponibilidad puede cambiar después.
- Se permite una preparación por servidor. El bot comprueba canal, permisos, capacidad y cambios en la cola antes de añadir el lote bajo el bloqueo de reproducción. Si existe repetición activa, se desconecta el receptor, cambia la cola o faltan pistas válidas, la solicitud se cancela.

## Comprobación

1. Ejecutar `node --test test/voice-dj.test.js test/voice.test.js test/voice-settings.test.js test/api.test.js` en Music. Las pruebas usan dobles de Discord y del catálogo.
2. En el panel ejecutar `npm run test:e2e -- voice-phase12.spec.ts 08-voice-commands.spec.ts --workers=1`. Los datos y cambios de estado son simulados.
3. Para una prueba real, instalar ambas versiones de la fase 12 en un entorno de prueba con voz habilitada, Ignite Sound y un canal libre. Activar el receptor, probar las preguntas sin música y después con una canción y con un directo. Comprobar las respuestas habladas y los estados en la pestaña.
4. Solicitar las cuatro radios con una cuenta que tenga una lista y favoritos. Verificar que la canción inicial sigue sonando. Pedir la sesión de una hora, comprobar duración, artista inicial y ausencia de los identificadores de ayer. Repetir cambiando la cola mientras se valida para confirmar la cancelación.

El evento SSE `voice.recognition` y la lectura autenticada `GET /api/v1/guilds/{guildId}/voice/recognition` devuelven solo `state`. El panel consulta el estado mientras la vista está visible para recuperar una conexión interrumpida o consultar otro shard. Algunos estados breves pueden no verse si solo funciona la consulta periódica.
