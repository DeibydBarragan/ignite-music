# Inicio e historial de Ignite

El inicio consulta las últimas 48 solicitudes de la cuenta en todos sus servidores. Agrupa canciones repetidas para la vista previa y mantiene cada solicitud en «Ver todo». El ranking de artistas usa esta misma ventana, agrupa por canal cuando existe y, para las otras filas, usa el nombre normalizado. Los nombres históricos pueden corresponder al canal que publicó el vídeo. El top semanal del servidor sigue usando la API del bot y sus exclusiones. No se consulta el historial de otras cuentas para construirlo en el navegador.

## Registro de reproducción

La migración `20261219_home_history.sql` es aditiva sobre `song_plays`. Los servicios anteriores pueden seguir insertando sus campos originales. Los valores nuevos de filas históricas se quedan en NULL. La versión anterior asociaba algunos temas automáticos a quien inició la cola, de modo que estos datos solo describen la atribución guardada en su momento.

| Dato | Interpretación |
| --- | --- |
| id, played_at | Identificador único e inicio del evento de DisTube. El mismo identificador se guarda en la sesión y se reutiliza al recuperar un corte o restaurar la cola. Una repetición completa inicia un nuevo evento. |
| play_kind | request, autoplay o unknown. Solo una petición humana nueva se asocia a una cuenta. |
| song_id, source, artist_key | Identidad de la pista en su origen y canal de YouTube cuando se conoce. |
| ended_at, end_reason | Cierre por fin, interrupción, error, salto, canción anterior, parada, canal vacío, desconexión o apagado. Una fila sin cierre no sirve para contar pistas terminadas. |
| emitted_ms | Milisegundos del contador de los recursos de audio. Los cambios de posición no suman el desplazamiento. Se mide la salida del reproductor, sin comprobar la recepción en Discord. |
| audience_ms | Parte de ese tiempo con al menos un humano presente y sin ensordecer según la caché de voz. No identifica oyentes ni prueba que alguien oyera el audio. Si falta la caché, la medida puede quedar en NULL. |

La escritura se hace al iniciar y al cerrar. Un cierre abrupto puede dejar un evento abierto o perder el tramo desde el último guardado de sesión. El modo de desarrollo excluye las solicitudes privadas. El servicio necesita acceso de escritura de servidor a Supabase. El panel usa el identificador de Discord de la identidad vinculada en Auth y una política de lectura por cuenta.

## Privacidad y conservación

El historial local conserva como máximo 500 filas por servidor. La sesión se considera caducada a los 30 minutos. En Supabase se conserva el historial hasta su eliminación por el administrador, sin purga automática. Las preferencias se asocian a la cuenta de Auth y se eliminan en cascada con ella. Para borrar el historial de una cuenta, el operador debe atender por separado la copia local y las filas de solicitudes asociadas en Supabase. No se guardan audio, una lista de asistentes ni minutos atribuidos a participantes individuales.

## Validación y reversión

1. Ejecutar `node --test test/play-history.test.js test/dev-mode.test.js`. Las pruebas usan recursos simulados y no envían música a Discord.
2. Para verificar una instalación beta en un canal de prueba, pedir una canción en modo normal, pausar, reanudar, adelantar y saltar. Verificar una sola fila, el motivo de salto y el contador sin el desplazamiento del salto. Con modo de desarrollo no debe aparecer una fila nueva. Probar además una repetición y una restauración de sesión.
3. Para revertir el servicio se puede volver a la beta anterior y conservar las columnas opcionales. El panel anterior ignora los nuevos campos. Para desactivar la lectura personal retirar la política `own_requested_plays` y mantener RLS activa. La tabla y los datos existentes se conservan.
