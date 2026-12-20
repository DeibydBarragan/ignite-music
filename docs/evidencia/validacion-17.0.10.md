# Validación de Music 17.0.10 en Windows

20 de diciembre de 2026. Servicio instalado `7bdd37f`, iniciado desde el código de Desktop 1.1.2-beta.1 con su supervisor y su perfil local. La prueba no reemplazó el instalador.

## Servicio publicado

Desktop registró el arranque como validado. La API local y la URL publicada por el túnel respondieron con HTTP 200. El registro de Supabase seguía renovándose al comprobar de nuevo a los 835 segundos de actividad. La consulta del reproductor sin credencial respondió 401.

- Discord conectó un shard. Se probaron la API del reproductor, la suscripción SSE, las consultas de canales, recomendaciones y canciones destacadas.
- Se contaron 12 favoritos y dos listas de la cuenta desde Supabase. No se usó una sesión web autenticada para esta comprobación.
- La búsqueda paginada de canciones y listas devolvió dos páginas de seis elementos cada una sin coincidencias de ID entre páginas. Respondieron el perfil de artista, canciones, álbumes y Presenting.
- En el canal vacío Tests, el servicio reprodujo mediante su API un vídeo público de 19 s en modo de prueba. El segundo bot recibió únicamente el audio del oficial y lo decodificó en memoria. Llegaron 948 tramas, 18,96 s de audio, cero errores y un intervalo máximo de 55 ms. El primer paquete tardó 8,456 s desde la solicitud, incluida la conexión al canal y la resolución del vídeo. La cola terminó vacía y ambos bots salieron del canal.
- El receptor de voz llegó a waiting durante la reproducción. No se probó una conversación humana. La vista previa de Sound respondió 401 sin su clave y 200 con la del proyecto. El launcher publicado no la suministra por defecto. Spotify sigue limitado a 100 pistas por lista larga sin las credenciales opcionales.

## Cambios locales posteriores a la validación

Los cambios de esta sección no forman parte del proceso publicado que se probó.

Se integraron los diagnósticos de cola y errores en los manejadores existentes de DisTube. La escucha de errores del receptor compartido se registra una vez. Desktop respeta NO_COLOR. Se agregó la importación explícita de IGNITE_SOUND_API_SECRET con almacenamiento cifrado y entrega al proceso de voz. La prueba con una clave ficticia comprobó el cifrado de Windows y que el secreto no se devuelve al consultar la configuración ni se escribe en el .env generado.

| Proyecto | Entradas moderadas iniciales en npm audit | Tras la corrección local |
|---|---:|---:|
| Music | 9 | 0 |
| Sound | 6 | 0 |
| Desktop | 11, solo desarrollo | 0 |
| Panel | 0 | 0 |

Las cifras incluyen dependientes transitivos. Los avisos de origen corresponden a [glob](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g), [amplificación de patrones en minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249) y [escape de patrones en minimatch](https://github.com/advisories/GHSA-c859-jr93-m5j4). En el servicio activo se confirmaron las nueve entradas moderadas de la cadena de instalación de Opus. No se observaron alertas altas o críticas en estas auditorías de npm.

Los adaptadores locales sustituyen la limpieza de rutas de instalación de Opus y de archivos temporales de empaquetado por llamadas a fs.rm y fs.rmSync sobre rutas literales. Solo cubren las llamadas utilizadas por esas dependencias. En Desktop se actualizaron las dependencias transitivas de ASAR y minimatch. No se aplicó npm audit fix --force.

## Repetición

En los cuatro proyectos ejecutar `npm audit` y `npm audit --omit=dev`. En Music y Sound ejecutar `npm run check`, `npm run lint`, `npm run typecheck` y `npm test`. En Desktop ejecutar `npm test`, `npm start -- --smoke-diagnostics` y `npm run dist:win -- --publish never` con el servicio fijado. Usar copias aisladas para npm ci y las compilaciones. Para volver a probar audio comprobar antes que Tests, el bot y la cola estén libres.

Las pruebas locales de Music dieron 325 aprobadas y 7 omitidas en Windows. Sound aprobó 58 y Desktop 75. Las instalaciones limpias de ambos servicios pudieron reconstruir sus módulos nativos y codificar y decodificar una trama Opus. Queda por comprobar el flujo de voz completo con una versión publicada que contenga los cambios locales.
