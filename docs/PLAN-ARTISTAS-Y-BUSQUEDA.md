# Perfiles de artistas y búsqueda con desplazamiento infinito

**Estado** · Fases 1 a 5 implementadas localmente el 17 de diciembre de 2026. El panel ya permite recorrer perfiles, álbumes y resultados paginados con la API Node. Quedan pendientes las comprobaciones de lanzamiento y la publicación. Los paquetes de escritorio y Rust siguen con la búsqueda anterior.

## Experiencia propuesta

Al buscar «Shakira» en **Todo**, aparece una tarjeta de artista con foto y nombre junto a los resultados habituales. Al abrirla, el panel muestra el perfil. Desde allí se puede abrir **Presentando a Shakira**, elegir una canción o entrar en un álbum. Al volver, se recuperan la búsqueda, las tarjetas ya cargadas y la posición de lectura. La música que suena continúa durante todo el recorrido.

En **Todo**, **YouTube** y **Playlists**, la primera tanda de 12 resultados públicos aparece como hoy. Al acercarse al final se añaden otros 12 debajo, hasta agotar lo que entregue la fuente. Las canciones favoritas y las listas guardadas mantienen su sitio. El usuario puede seguir leyendo aunque falle la siguiente carga.

### Pantallas y acciones

| Vista | Contenido y comportamiento |
| --- | --- |
| Todo | Mostrar una tarjeta destacada solo ante una coincidencia clara. Si hay varios artistas del mismo nombre, ofrecer «Ver artistas». La búsqueda musical sigue disponible aunque falle la de artistas. |
| Artistas | Nuevo filtro con foto, nombre y datos de identificación disponibles. Permite elegir entre homónimos y cargar más artistas. Al pulsar un nombre con ID de artista conocido, abrir directamente el perfil. Si solo se conoce el texto, abrir este filtro con el nombre. |
| Perfil | Botón Volver, imagen, nombre y descripción opcional. Debajo, Presenting si se confirma, canciones más escuchadas, álbumes y sencillos/EP. Mostrar «Ver todas» o «Ver todos» cuando la fuente permita ampliar la sección. |
| Presenting | Tarjeta con portada y título localizado. Abrir el detalle, reproducir, poner a continuación, añadir a la cola o guardar con los controles de playlist existentes. Si no existe una coincidencia fiable, omitir la tarjeta. |
| Canciones | Reutilizar las tarjetas y acciones actuales. Al ampliar, cargar la lista de canciones del artista con su propio cursor. Distinguir una selección popular de un catálogo completo. |
| Álbum | Portada, título, artista, año cuando esté disponible y pistas numeradas en orden. Permitir reproducir y encolar el disco o pistas sueltas. Conservar colaboraciones, ediciones y repeticiones legítimas. |
| Playlists | Listas guardadas y después resultados públicos. Mantener la prioridad actual de Presenting en la primera tanda pública, sin duplicarlo ni reordenar al cargar más. |

La navegación ocupará el panel de música, con historial para volver de álbum a perfil y de perfil a búsqueda, también en móvil. Abrir una ficha nunca inicia reproducción. Las acciones de grupo respetarán permisos y espacio de cola, informarán de pistas omitidas y evitarán duplicar envíos. Si solo se ha cargado una parte del disco, resolver el resto antes de ofrecer reproducirlo entero.

Quedan fuera de esta entrega los cambios de audio, el editor de clips, los comandos de Discord, la unificación con perfiles de Spotify y la descarga de catálogos a una base de datos. Se mantienen la importación por URL, Top, Radio y la navegación de biblioteca fuera de una búsqueda.

## Evidencia y límites actuales

En consultas públicas sin credenciales, con idioma español y región Colombia, se obtuvo lo siguiente para «Shakira». Son observaciones puntuales de viabilidad. El orden y los recuentos pueden variar entre consultas.

| Consulta | Observación | Consecuencia |
| --- | --- | --- |
| YouTube WEB, búsqueda general | 19 entradas de vídeo en la primera respuesta y 20 IDs nuevos en la siguiente | Hay continuación real. Guardar los 7 sobrantes al servir los primeros 12. |
| YouTube WEB, filtro de playlists | 19 playlists en la primera respuesta y 20 en la segunda, con 19 IDs nuevos respecto a la primera. También aparecieron cursos. | Filtrar por tipo y deduplicar por ID entre páginas. |
| YouTube Music WEB_REMIX, artista | El perfil devolvió 5 canciones destacadas con enlace para ampliar, álbumes y sencillos/EP. El primer álbum consultado devolvió 24 filas de pistas. | Usar el ID del artista y seguir los enlaces de cada sección, sin deducir la discografía buscando texto. |
| Presenting | El ID de «Presentando a Shakira» no aparecía en el perfil consultado. La búsqueda actual sí encontró la lista de YouTube Music. En su detalle, 39 de 40 filas enlazaban al ID de la artista. | Consultar la lista por separado y contrastar sus créditos con el perfil. Exigir coincidencia en todas las pistas descartaría listas válidas. |

Para repetir la comprobación, consultar `search` con el cliente WEB, recorrer la continuación de la sección principal y comparar los conjuntos de IDs. Repetir con el filtro de playlists. En WEB_REMIX buscar el artista, abrir su `browseId` con `browse`, seguir un álbum y contrastar los créditos de la lista obtenida por `searchPlaylistsDirect` con ese ID. Registrar cantidades y tipos, sin guardar tokens de continuación. Estas llamadas de exploración quedan fuera de las pruebas automatizadas.

El acceso de Innertube puede cambiar. Como referencia secundaria, la documentación comunitaria de [búsqueda](https://ytmusicapi.readthedocs.io/en/stable/reference/search.html) y [navegación de YouTube Music](https://ytmusicapi.readthedocs.io/en/stable/reference/browsing.html) describe la separación entre búsquedas, artistas y álbumes. La propuesta conserva Node y aísla el análisis de respuestas en adaptadores pequeños.

### Límites detectados antes de la implementación

- En `ignite-frontend`, `hooks/use-live-search.ts` y `features/music/hooks/use-playlist-search.ts` piden 12 elementos. `lib/ignite-api.ts` devuelve arreglos y puede ocultar un fallo como un resultado vacío.
- En `features/music/components/music-view/`, `music-view.tsx` recorta los resultados combinados en páginas de 24 y `search-results-section.tsx` presenta paginadores. También hay que retirar ese recorte para las búsquedas remotas.
- En `ignite-music`, `src/api/middleware/validate.js` limita cada petición a 15. `src/api/v1/ops/discovery.js` guarda resultados por consulta y límite. `src/music/innertube.js` solo aprovecha la primera respuesta y descarta resultados al alcanzar el límite. El texto del canal tampoco identifica de manera fiable a un artista.

## Plan de ejecución

### 1. Establecer los contratos y las pruebas de datos

Definir primero los contratos en `openapi.yaml`, los validadores y los esquemas del panel en `lib/schemas/music.ts`. Mantener el proxy autenticado `/api/music/[...path]` y comprobar el paso de parámetros y cancelaciones. Todas las rutas de la tabla llevan el prefijo `/api/v1`.

| Método y ruta propuestos | Respuesta |
| --- | --- |
| `GET /search?q=…&paged=1&limit=12` | Vídeos y canciones, con `query`, `results` y `nextCursor`. |
| `GET /search/playlists?q=…&paged=1&limit=12` | Mismo contrato para playlists. Mantener el alias `/search?type=playlist`. |
| `GET /search/artists?q=…` | Artistas con `artistId`, nombre, imagen opcional y datos de identificación disponibles. |
| `GET /artists/{artistId}` | Cabecera, secciones iniciales, disponibilidad de ampliación y referencia a Presenting si ya está verificada. |
| `GET /artists/{artistId}/presenting` | Playlist verificada o `null`. Resolver en paralelo al perfil si falta en caché. Un fallo temporal permite reintento. |
| `GET /artists/{artistId}/songs` | Canciones del listado ampliado. |
| `GET /artists/{artistId}/albums?kind=album` | Lanzamientos con ID, título, portada, tipo y año si existen. Usar `kind=single_ep` para sencillos y EP. |
| `GET /albums/{albumId}` | Metadatos y pistas en orden, con posición, créditos, disponibilidad e ID de vídeo reproducible cuando exista. |

Las colecciones aceptan `limit` y `cursor`, con `nextCursor: null` cuando se agotan. En las dos búsquedas existentes conservar exactamente `{query, results}` sin `paged=1`, incluidos los usos del editor y otros clientes. Añadir métodos paginados en vez de cambiar la firma de los actuales. Validar identificadores y destinos del proveedor en servidor, sin aceptar URLs de continuación del navegador.

**Salida de fase** · Ejemplos válidos de primera página, continuación, fin, error y perfil parcial. Pruebas con respuestas reducidas y anonimizadas para las variantes de vídeo, playlist, curso, artista, álbum y créditos. Confirmar qué versión de Node usa el escritorio antes de activar nada.

#### Resultado de la fase 1

- En [OpenAPI](../openapi.yaml), `paths` describe las operaciones activas. En la fase 1 se definieron ocho propuestas en `components.pathItems`. En la fase 2 se integraron las dos búsquedas en las rutas existentes y en la fase 4 se activaron las seis operaciones del catálogo en Node.
- Los [validadores de entrada](../src/api/middleware/discovery-params.js) están preparados para conectarse a las rutas por fase. Un cursor es un identificador opaco de 22 a 64 caracteres. El servidor deberá validar su vigencia y su correspondencia con la consulta en la fase 2.
- En el panel, `lib/music-discovery.ts` y `lib/schemas/music.ts` exigen `nextCursor` en las colecciones paginadas. En el perfil, `presenting` omitido significa pendiente y `null` significa ausencia confirmada. Una pista bloqueada conserva posición y título con `song: null`. Los métodos actuales siguen devolviendo arreglos. El cliente HTTP combina la cancelación con el tiempo de espera y el proxy conserva los errores estructurados 502 y 504 de descubrimiento.
- Se añadieron [ejemplos de API](../test/fixtures/api-contract/discovery-pages.json) y [respuestas sintéticas reducidas de Innertube](../test/fixtures/innertube-discovery.json). El análisis de continuaciones, cursos y créditos reales corresponde a las fases 2 y 4.
- Los archivos locales de escritorio en `resources/bin` y `dist/win-unpacked/resources/bin` contienen Node 22.18.0. El paquete de verificación beta contiene 22.23.5. Los tres incluyen un servicio con versión 17.0.0 en su manifiesto de npm. La copia de desarrollo apunta a la revisión `3f360b8` de integración. Los tres enrutadores coinciden y todavía envían solo la consulta y el límite. Se inspeccionaron los archivos locales sin iniciar el bot.

Para repetir las comprobaciones desde el bot con ambos repositorios en carpetas hermanas, ejecutar lo siguiente. La primera prueba funciona también con el repositorio del bot por separado.

```powershell
node --test test/discovery-contract.test.js
node --experimental-strip-types scripts/check-discovery-panel.js
npm --prefix ../ignite-frontend test -- tests/music-discovery.test.ts
```

Pasaron las cuatro verificaciones del bot con 235 pruebas aprobadas y 7 omitidas. El panel pasó tipos, lint y 129 pruebas. Los esquemas del panel aceptaron 14 ejemplos del bot. La auditoría adicional de npm informó de 11 dependencias afectadas, 6 de gravedad moderada, 4 altas y 1 crítica. Las versiones de las 11 ya estaban presentes antes de la fase 1. Su actualización queda pendiente por separado.

### 2. Implementar páginas reales en Node

1. Extraer módulos de búsqueda y continuación desde `src/music/innertube.js` y operaciones desde `src/api/v1/ops/discovery.js`. Registrar las rutas en `src/api/v1/discovery.routes.js`. Mantener los nuevos módulos de `src/` en 250 líneas o menos.
2. Leer tanto la respuesta inicial como las acciones de continuación de la lista principal. Ignorar anuncios, cursos y carruseles ajenos. Conservar el orden y filtrar por `videoId` o `playlistId`. Buscar Presenting una vez por búsqueda de playlists y conservar el elemento que desplace.
3. Servir primero los elementos pendientes. Si quedan 7 y se piden 12, completar con 5 nuevos de la continuación y guardar el resto. Mientras haya elementos pendientes debe existir cursor, incluso si YouTube ya no entrega otro token.
4. Emitir cursores opacos aleatorios. Guardar en servidor consulta normalizada, tipo, región, tamaño, continuación, sobrantes e IDs vistos. Vincular también el recurso y el filtro en perfiles. Usar caché acotada con caducidad inicial de 15 minutos desde el último uso. Si hay varias instancias, usar afinidad o almacenamiento compartido antes de activar.
5. Agrupar solicitudes simultáneas del mismo cursor y devolver la misma página al reintentar. Separar cachés de búsquedas antiguas y paginadas. Detener tokens repetidos y limitar a dos continuaciones sin avance por petición. Si aún queda una continuación válida, ofrecer avance manual en lugar de entrar en bucle.
6. Distinguir consulta vacía de fallo. Devolver errores estructurados para cursor incompatible (400), expirado (410), límite de peticiones (429) o proveedor no disponible (502/504). Mantener la alternativa de yt-dlp solo para la primera página si procede, indicando que no hay continuación disponible. Evitar mezclar proveedores a mitad de búsqueda.

**Salida de fase** · Una fuente simulada de 40 resultados únicos entrega 12, 12, 12 y 4, sin pérdidas ni repeticiones. Repetir una solicitud no consume la página siguiente. Los consumidores anteriores pasan sus pruebas sin cambios.

#### Resultado de la fase 2

Las [rutas de descubrimiento](../src/api/v1/discovery.routes.js) mantienen la respuesta anterior al omitir `paged` y `cursor`. El modo nuevo se activa con `paged=1`. La primera tanda usa 12 resultados de forma predeterminada. Se admite un tamaño de 1 a 15.

| Solicitud GET al bot | Uso |
| --- | --- |
| `/api/v1/search?q=Shakira&paged=1` | Primera página de vídeos |
| `/api/v1/search/playlists?q=Shakira&paged=1` | Primera página de playlists, equivalente a añadir `type=playlist` en la ruta general |
| `/api/v1/search?q=Shakira&paged=1&cursor=<nextCursor>` | Siguiente página de vídeos con el valor opaco de la respuesta anterior |

En el panel, usar los métodos de `discoveryApi` a través del proxy. Para continuar, mantener consulta, filtro y tamaño. Si `nextCursor` es nulo, finalizar. Si queda cursor y llegan menos elementos de los solicitados, permitir avance manual. Reintentar el mismo cursor tras fallos temporales. Con HTTP 410, actualizar la búsqueda desde el inicio.

El [lector de YouTube](../src/music/innertube-search.js) separa la lista principal de carruseles, cursos y anuncios. La prioridad de Presenting en playlists sigue siendo una heurística de búsqueda. El perfil aplica además la verificación de créditos de la fase 4.

La [paginación](../src/api/v1/ops/search-pages.js) conserva sobrantes, descarta IDs repetidos y comparte peticiones simultáneas. La caché admite 500 entradas por proceso con vigencia de 15 minutos desde el último uso. Un reinicio o una expulsión por capacidad también pueden invalidar cursores. En varias instancias se necesita afinidad o una caché compartida. Si falla la primera consulta y se obtienen resultados por yt-dlp, esa respuesta termina sin cursor.

**Verificación sin conexión** · La simulación de 40 elementos produjo 12, 12, 12 y 4 en orden. Se probaron también caducidad, reintentos tras un fallo parcial, dos continuaciones sin avance, tokens repetidos, compatibilidad y errores HTTP. Pasaron las cuatro puertas del bot con 201 archivos comprobados, 246 pruebas aprobadas, 7 omitidas y 0 fallos. Los esquemas del panel aceptaron los 14 ejemplos de contrato.

```powershell
node --test test/search-pages.test.js test/discovery-contract.test.js test/api.test.js
node --experimental-strip-types scripts/check-discovery-panel.js
```

**Comprobación pública** · En dos ejecuciones con «Shakira» se consultó YouTube desde el enrutador local de Node sin iniciar Discord. En cada ejecución se obtuvieron cuatro páginas de 12 vídeos y cuatro de 12 playlists, con 48 IDs distintos por tipo y continuación disponible. La segunda página coincidió al repetirla, incluso alternando las dos rutas de playlists. Los esquemas del panel validaron los datos. Los recuentos pueden cambiar con YouTube. Esta comprobación cubre la API, no el desplazamiento en pantalla.

### 3. Activar el desplazamiento infinito en el panel

- Compartir el manejo de páginas entre los dos hooks. Mantener la espera de 350 ms, los límites de longitud y la exclusión de URLs. Cancelar con `AbortController` al cambiar consulta, filtro o servidor e ignorar respuestas atrasadas.
- Conservar favoritos y listas guardadas en primer lugar. En `build-search-results.ts` y `build-playlist-search-results.ts` indexar por ID estable, incluida la clave `list` de las URLs. Evitar comparar cada tarjeta contra todo el catálogo. Nunca mover resultados anteriores al añadir otra página.
- Sustituir el recorte y ambos paginadores de búsquedas remotas por un marcador observado con `IntersectionObserver` dentro del contenedor que realmente se desplaza. Pedir la tanda siguiente a unos 300 px del final. Permitir una sola carga a la vez y limitar la carga automática si el marcador sigue visible sin desplazamiento.
- Mostrar el número cargado, un indicador al pie y un botón «Cargar más» accesible por teclado. Comunicar avances con `aria-live`. Ante error conservar tarjetas y mostrar «Reintentar». Ante caducidad ofrecer «Actualizar búsqueda» sin borrar la vista hasta recibir la primera página. Al terminar, desconectar el observador.
- Conservar la vista y el foco al volver desde un detalle. En Favoritos buscar localmente sin llamadas públicas. Medir fluidez y memoria con 300 tarjetas antes de decidir si virtualizar la lista.

**Salida de fase** · Con datos suficientes, en Todo, YouTube y Playlists se ven al menos 36 resultados públicos distintos con desplazamiento, sin pulsar un paginador. En móvil y escritorio se puede volver a la misma tarjeta tras abrir un detalle.

#### Resultado de la fase 3

En `ignite-frontend`, `MusicView` conserva la paginación del catálogo y monta `MusicSearchResults` con una clave por servidor, filtro y consulta. El cambio de clave cancela la búsqueda anterior. Los dos buscadores usan `usePagedSearch` y conservan la espera de 350 ms. Las búsquedas en Favoritos son locales. Los enlaces mantienen su flujo de importación.

`SearchFooter` observa el final de la lista con un margen de 300 px. Permite una petición a la vez y se pausa al abrir un detalle. Si una página llega incompleta y aún existe cursor, queda disponible «Cargar más». Si el cursor caduca, «Actualizar búsqueda» conserva las tarjetas mientras llega la nueva primera página. Los bots que ignoran `paged=1` muestran una sola tanda. Para continuar, el panel necesita la API de la fase 2 en el bot que atiende la consulta.

**Datos públicos** · En Chromium se buscó «Shakira» en Todo, YouTube y Playlists. En cada filtro, el desplazamiento añadió dos tandas de 12 a la primera y dejó 36 tarjetas con 36 IDs distintos. Solo para esta comprobación se dirigieron las peticiones de búsqueda del navegador al enrutador local de Node con autorización efímera. La sesión del panel, Discord y los demás servicios se simularon. No se probó un despliegue ni el túnel de producción.

**Pruebas repetibles** · Desde `ignite-frontend`, ejecutar los siguientes comandos con los datos simulados de Playwright.

```powershell
npm run typecheck
npm run lint
npm test
npm run test:e2e -- e2e/10-music-search.spec.ts e2e/music-infinite-scroll.spec.ts --workers=2
```

En la prueba local de 300 canciones se observaron 25 peticiones. En una ejecución con Chromium sin interfaz, el uso de memoria del montón JavaScript después de la recolección de basura pasó de 15 MiB tras la carga inicial a 30 MiB. El intervalo entre cuadros durante 60 desplazamientos tuvo mediana y percentil 95 de 17 ms. Son valores orientativos del servidor de desarrollo con portadas sintéticas. Se mantiene la rejilla actual sin virtualización y se recomienda repetir la medición en un móvil físico antes de publicar.

**Verificación del 17 de diciembre** · Pasaron los 15 casos de navegador del buscador y las 132 pruebas unitarias del panel. Pasaron también tipos y lint. La ejecución completa de Playwright terminó con 37 aprobadas y 5 fallidas. Dos pruebas buscan el texto «Música Offline» en la barra y tres esperan la edición de comandos de voz en una sesión que muestra el catálogo de consulta. Esas pantallas quedan fuera de esta entrega. El bot pasó sintaxis, lint y tipos, con 246 pruebas aprobadas y 7 omitidas.

### 4. Resolver artistas, discografía y Presenting

- Añadir un adaptador de YouTube Music que reconozca entidades por el tipo de página y su ID. Conservar varios artistas acreditados. Usar los enlaces de ampliación que entregue el proveedor y guardar sus parámetros en servidor. No fabricar una lista completa cuando solo esté disponible una selección.
- Separar álbumes y sencillos/EP con los datos de la fuente. Deduplicar lanzamientos por ID de álbum y pistas de un disco por posición y disco. Si faltan datos, omitir el campo o mostrar la indisponibilidad de la pista.
- Para Presenting, comprobar primero una referencia editorial inequívoca del perfil. En caso contrario buscar «Presenting», «Presentando a» y «Presentamos a» con el nombre normalizado. Validar el origen de YouTube Music, el título y la identidad en los créditos. Un prefijo de ID o el texto del autor por sí solos no bastan.
- Como criterio inicial para candidatos indirectos, exigir que el ID aparezca en al menos 4 de las primeras 5 pistas con créditos verificables. Si hay menos de 5, exigir al menos 3 coincidencias y unanimidad. Si hay ambigüedad, omitir la lista. Ajustar este umbral con casos de colaboraciones y homónimos antes del lanzamiento.
- Guardar la coincidencia por artista y región. Distinguir ausencia confirmada de fallo temporal. Cargar perfil y canciones aunque tarde o falle Presenting. Evitar consultas por cada tarjeta de resultados.

**Salida de fase** · Las pruebas cubren artista con lista válida, homónimos, lista de fans, artista sin lista, catálogo parcial, colaboraciones y álbum con pistas bloqueadas. La búsqueda general sigue funcionando si falla YouTube Music.

#### Resultado de la fase 4

El [adaptador de YouTube Music](../src/music/ytmusic-pages.js) lee las fichas, los enlaces de cada sección y las pistas. La [operación de catálogo](../src/api/v1/ops/catalog.js) comparte las peticiones simultáneas de un perfil, mantiene sus enlaces internos y usa el paginador de la fase 2. Cada cursor pertenece a su consulta, recurso, filtro, idioma, región y tamaño de página. Cuando falta un enlace, la colección devuelve solo la selección disponible. El panel debe respetar `canExpand`.

La [resolución de Presenting](../src/music/ytmusic-presenting.js) se solicita aparte. Comprueba el título, el origen editorial en la ficha de la lista y los créditos por ID. Si hay varias coincidencias verificadas o ninguna, devuelve `null`. Los errores temporales permiten reintentar la operación sin invalidar las canciones. La caché regional guarda los perfiles unos 15 minutos y las resoluciones de Presenting unos 30 minutos.

**Comprobación local del 17 de diciembre de 2026** · Se montó el enrutador de Node en la interfaz local con un secreto temporal. Se consultaron datos públicos de YouTube Music en español para Colombia y se validaron las respuestas con los esquemas del panel. Se solicitaron páginas de 12 hasta recibir `nextCursor: null`. Las cantidades corresponden a esa consulta y pueden cambiar.

| Perfil | Canciones únicas y páginas | Álbumes | Sencillos y EP | Presenting verificada |
| --- | --- | --- | --- | --- |
| Shakira | 149 en 13 | 20 | 48 | Presentando a Shakira |
| Daft Punk | 147 en 13 | 11 | 25 | Presenting Daft Punk |
| Rosalía | 107 en 9 | 5 en la selección, sin ampliación | 27 | Presentando a Rosalía |

Las tres colecciones de cada artista terminaron sin IDs repetidos. También se abrió un álbum por artista, con 17, 13 y 18 pistas respectivamente, y un sencillo con dos artistas acreditados. Una búsqueda sin coincidencias devolvió una página vacía. Algunas selecciones omiten la duración o los créditos del lanzamiento. El panel debe tratar la duración cero como desconocida y admitir una lista vacía de créditos.

Para repetir el recorrido, buscar el nombre en `GET /api/v1/search/artists`, tomar el ID de la ficha correspondiente y consultar el perfil, Presenting y las tres colecciones de la tabla de rutas. Conservar los filtros al enviar el cursor siguiente. Abrir un lanzamiento por su `albumId` y comprobar la unicidad de cada par disco y posición. Las consultas públicas son independientes de las pruebas automatizadas y no requieren conectar Discord.

**Pruebas sin red** · Ejecutar `node --test test/catalog.test.js test/api.test.js test/discovery-contract.test.js test/openapi.test.js` y el comprobador de esquemas de la fase 1. Pasaron sintaxis, lint y tipos, con 256 pruebas aprobadas, 7 omitidas y 14 ejemplos aceptados por el panel. Los homónimos, los fallos temporales, las pistas bloqueadas y los discos múltiples se comprobaron con datos simulados.

### 5. Integrar la navegación y las acciones musicales

Añadir en `ignite-frontend/features/music/` el filtro Artistas, la tarjeta destacada, las vistas de perfil, colección y álbum, y la navegación de retorno. En Todo, pedir únicamente un resumen de artistas tras la espera de búsqueda. Pedir el catálogo al abrir la ficha. Reutilizar `SongCard`, `PlaylistCard`, `PlaylistDetailModal` y `usePlaylistActions` donde correspondan.

Mantener montado el reproductor. Reutilizar las operaciones autorizadas para reproducir, guardar y encolar, con las modificaciones de cola serializadas en Node mediante `withPlayLock`. Si un álbum carece de una playlist reproducible, resolver sus pistas en orden y comprobar la capacidad antes de encolar. Evitar que pulsar el nombre del artista dispare también la acción de la tarjeta.

**Salida de fase** · Recorrer búsqueda → artista → álbum → pista → volver dos veces sin perder posición, consulta ni reproducción. Verificar acciones con permisos y sin ellos, cola casi llena, interacción táctil y teclado, temas claro y oscuro.

#### Resultado de la fase 5

En el panel, `features/music/components/artists/` contiene la búsqueda, el perfil, la lista de lanzamientos y el detalle del álbum. Todo solicita un resumen de cinco artistas y destaca una coincidencia exacta y única de ese resumen. El filtro Artistas permite elegir entre homónimos. Los créditos con identificador abren la ficha y los nombres sin identificador llevan a la búsqueda de artistas. Volver recupera las vistas anteriores, sus páginas, el foco y la posición. El historial se conserva en el panel mientras no cambien la consulta, el filtro o el servidor.

Presenting se resuelve después de obtener el perfil cuando falta en caché. Si falla, la ficha conserva el acceso a las canciones y ofrece reintentar la consulta. Se reutilizan los controles de las playlists y los favoritos. El [bot](../src/api/v1/ops/album-playback.js) reconoce la URL del álbum en la operación de reproducción existente. Tras comprobar el canal de voz resuelve todas las páginas, omite las pistas bloqueadas y comunica cuántas omitió. Rechaza el envío si supera el límite de la lista o si falta espacio en la cola. Vuelve a comprobar el espacio bajo el bloqueo del servidor antes de una única inserción. Al iniciar una lista con la cola vacía, conserva la primera pista.

**Comprobación local** · Se abrió el perfil de Shakira, su tarjeta «Presentando a Shakira» y el álbum «Las Mujeres Ya No Lloran» con 17 pistas en el panel de desarrollo conectado mediante Playwright al enrutador local con datos públicos de YouTube Music. La cuenta y el servidor de Discord eran simulados. La escucha en Discord, la persistencia remota y el despliegue quedan fuera de esta comprobación.

**Verificación del panel** · Pasaron tipos, lint, 134 pruebas unitarias y 24 pruebas seleccionadas de Chromium. Incluyen escritorio oscuro, móvil claro, interacción táctil simulada, teclado, detalle de Presenting, regreso al perfil y a la búsqueda, paginación, recuperación y bloqueo de acciones sin voz. Para repetir el recorrido con servicios simulados, iniciar `npm run dev` en el panel y ejecutar en otra terminal del mismo proyecto lo siguiente.

```powershell
npx --no-install playwright test e2e/music-artists.spec.ts e2e/10-music-search.spec.ts e2e/music-infinite-scroll.spec.ts e2e/playlist-rename.spec.ts e2e/playback-recovery.spec.ts --workers=3
```

**Verificación del bot** · Pasaron las comprobaciones de sintaxis, lint y tipos, con 260 pruebas aprobadas y 7 omitidas. Para repetir los casos de permisos, orden, pistas omitidas y espacio disponible, ejecutar `node --test test/album-playback.test.js`.

### 6. Verificar, publicar y poder revertir

| Área | Comprobaciones antes de activar |
| --- | --- |
| API Node | Ampliar `test/discovery-ops.test.js`, `test/api.test.js`, `test/openapi.test.js` y ejemplos de contrato. Ejecutar `npm run check`, `npm run lint`, `npm run typecheck` y `npm test` sin depender de servicios reales. |
| Panel | Probar cancelaciones, cambio rápido de filtro, favoritos repetidos, cursor caducado, respuestas vacías y errores en segunda página. Ampliar `e2e/10-music-search.spec.ts` y añadir el recorrido del perfil. Ejecutar typecheck, lint, pruebas unitarias y `npm run test:e2e`. |
| Rendimiento | Medir tiempo hasta la primera tanda y las siguientes, solicitudes por búsqueda, duplicados y uso de memoria. Comparar el percentil 95 de la primera tanda con la versión actual en iguales condiciones. Objetivo inicial de regresión máxima del 10 %. |
| Compatibilidad | Probar el paquete de escritorio que incluye Node. Si se usa Rust, validar el mismo contrato en `rust/crates/bot/src/api/rutas/descubrimiento.rs` antes de habilitarlo allí. Mantener el comportamiento anterior donde falten capacidades. |

Publicar primero la API compatible. Activar después el desplazamiento infinito y, por separado, los perfiles. Registrar tiempos, errores y páginas por sesión sin consultas personales ni cursores. Si falla el proveedor de artistas, desactivar solo los perfiles. Si falla la paginación, volver a la búsqueda inicial conservando los clientes antiguos.

**Orden recomendado** · Entregar primero las fases 1–3 para superar el límite actual en canciones, vídeos y playlists. Las fases 4–5 aprovechan esas mismas páginas para el catálogo. Aplicar las verificaciones de la fase 6 a cada entrega antes de habilitarla.

### Registro de la fase 6 · Entrega de prueba

Los dos repositorios tienen ramas independientes `codex/discovery-phase6`. La del bot parte de la beta anterior de Node y la del panel de su rama principal. Los cambios locales de normalización, recuperación de reproducción y migración a Rust quedaron fuera de estos commits.

- **Bot** · [bbfe09f](https://github.com/DeibydBarragan/ignite-music/commit/bbfe09fe102ddf270508a33cd9e5c262047d8f98). Sintaxis de 180 archivos, lint y tipos correctos. Pasaron 260 pruebas y se omitieron 7 en Windows. El panel aceptó los 14 ejemplos del contrato. Con el Node portátil de escritorio pasaron 22 pruebas de catálogo, álbumes y paginación.
- **Panel** · [79075f0](https://github.com/DeibydBarragan/ignite-frontend/commit/79075f03300990536ea5424998e1a2ee8ec8d51f). Pasaron tipos, lint, compilación, 119 pruebas unitarias y 45 de Chromium. Los recorridos de navegador con servicios simulados incluyen reintentar tras el rechazo de un álbum por falta de espacio.
- **Rendimiento local** · Con Node 22.18.0 se hicieron 80 consultas después de cinco de calentamiento y se simuló una demora del proveedor de 45 ms. El p95 pasó de 62,71 a 62,70 ms (−0,02 %). Para la segunda página fue de 62,67 ms. Hubo una solicitud al proveedor por página, cero duplicados y una variación de 4 862 208 bytes en el montón conjunto de ambos servidores. El [protocolo de la beta](https://github.com/DeibydBarragan/ignite-music/blob/bbfe09fe102ddf270508a33cd9e5c262047d8f98/docs/discovery-beta.md) incluye los comandos para repetir la medición.
- **Proveedor real** · El servicio local obtuvo tres páginas de 12 vídeos y tres de 12 playlists de YouTube, sin repeticiones dentro de cada búsqueda y con continuación disponible. En YouTube Music se obtuvo «Presentando a Shakira», dos páginas de 12 canciones sin coincidencias entre ellas, 12 lanzamientos y un álbum de 24 pistas sin omisiones. Esta prueba no abrió una sesión de voz ni modificó colas de Discord.
- **Distribución** · La [beta 17.0.1-beta.2](https://github.com/DeibydBarragan/ignite-music/releases/tag/service-v17.0.1-beta.2) contiene paquetes x64 para Windows y Linux. Se verificaron las dos firmas, tamaños y sumas SHA-512. El actualizador de escritorio ofreció la versión desde el canal beta y la excluyó del estable.
- **Seguimiento** · `sessionStorage.getItem("ignite_v2_discovery_stats")` permite revisar páginas, errores y tiempos sin consultas ni cursores. Para deshabilitar perfiles o paginación en otra compilación, usar respectivamente `NEXT_PUBLIC_MUSIC_ARTISTS=0` o `NEXT_PUBLIC_MUSIC_PAGING=0`. Volver al canal estable previene futuras betas. Para bajar una versión instalada hace falta restaurar una copia firmada anterior.
- **Auditoría** · Sin avisos en el panel tras actualizar Next.js a 16.4.6. El bot mantiene tres entradas altas en la cadena de instalación de Opus y dos moderadas. La prueba con tar 8 falló en la extracción nativa. Con tar 7.5.24 se reconstruyeron y cargaron los módulos de voz en Windows. Resolver la auditoría antes de integrar en la rama principal.

### Verificación del despliegue

La [vista previa protegida](https://ignite-frontend-unq0lv06v-deibydbarragans-projects.vercel.app/#music) del commit `79075f0` está en estado Ready. Se configuraron la URL pública y la clave anónima de Supabase solo para la rama de prueba. La portada respondió HTTP 200 con acceso autorizado. Producción conservó su despliegue anterior.

En la comprobación remota, `/api/music/health` y la búsqueda de artistas devolvieron HTTP 503. El panel no encontró un túnel activo en Supabase ni una URL persistente de respaldo. Para completar el recorrido remoto, el panel necesita una instancia accesible de la beta. Comprobar que la ruta de salud devuelve 200 y que la búsqueda de artistas ofrece resultados. Probar después dos páginas de canciones y playlists, Presenting y un álbum. Evitar modificar el anuncio compartido de producción para esta prueba.

Se comprobó el recorrido local con Next.js compilado, el enrutador autenticado de la beta y los proveedores reales. Las nueve solicitudes devolvieron HTTP 200. Hubo 24 vídeos y 24 playlists sin repeticiones por categoría, 9 artistas, el perfil y Presenting de Shakira, 12 lanzamientos y 12 entradas en la primera página del álbum. La reproducción en Discord queda sin validar en esta entrega.
