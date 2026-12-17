# Búsqueda paginada y artistas en la beta de Node

La búsqueda clásica conserva su formato. Para solicitar páginas, enviar `paged=1` y reutilizar los parámetros de la primera petición junto con el nuevo `cursor`. Los cursores caducan a los 15 minutos y pueden perderse antes por reinicios o expulsión de caché. Ante un 410, iniciar otra búsqueda. El contrato de cada ruta figura en [OpenAPI](../openapi.yaml).

El panel debe admitir una respuesta clásica sin cursor y ocultar el filtro de artistas si el servicio carece de la ruta de búsqueda de artistas. Un fallo temporal del proveedor permite reintentar. La ausencia de una lista Presenting identificable se representa con `null`. El servicio en Rust queda fuera de esta beta.

## Reproducir la comparación local

Usar el ejecutable de Node de escritorio y la carpeta del servicio anterior con sus dependencias instaladas. Para un paquete de Windows, desde la raíz del repositorio y con `$resources` apuntando a la carpeta de recursos de escritorio, ejecutar

```powershell
& "$resources/bin/node.exe" --expose-gc scripts/benchmark-discovery.js "$resources/service/bundled" 80 45
node --experimental-strip-types scripts/check-discovery-panel.js
```

El segundo comando requiere el panel en la carpeta hermana `ignite-frontend` con sus dependencias. El primero compara dos servidores HTTP locales, descarta cinco consultas de calentamiento y simula un proveedor con 45 ms de demora. Falla si cambia el orden de la primera página, hay repetidos entre las 24 pistas o la regresión del p95 supera el 10 %.

Con Node 22.18.0 y 80 consultas, el p95 fue de 62,71 ms en el servicio anterior, 62,70 ms en la primera página de la beta y 62,67 ms en la siguiente. Hubo 80 solicitudes al proveedor por cada serie y cero duplicados. La variación del montón de ambos servidores juntos fue de 4 862 208 bytes. Estos valores miden el procesamiento local con datos controlados. La latencia real depende del proveedor y de la red.

## Alcance y reversión

Usar primero el canal beta del servicio y comprobar la búsqueda clásica. Verificar en la vista previa las continuaciones de canciones y playlists y después el perfil, sus álbumes y Presenting. Para aislar problemas del panel, recompilar con `NEXT_PUBLIC_MUSIC_ARTISTS=0` para ocultar perfiles o con `NEXT_PUBLIC_MUSIC_PAGING=0` para restaurar la primera página de canciones y playlists. Las dos opciones son independientes. La pestaña conserva en `sessionStorage` bajo `ignite_v2_discovery_stats` contadores de páginas, errores y tiempos, sin texto de búsqueda ni cursores.

Cambiar al canal estable evita futuras betas. Para retirar una beta ya instalada, restaurar el servicio firmado anterior o distribuir una beta posterior con la reversión. Cambiar de canal por sí solo no baja la versión instalada.

La auditoría de npm sigue señalando la dependencia de instalación `@discordjs/opus → @discordjs/node-pre-gyp → tar`. La versión 8 de tar rompe la extracción del módulo nativo en esta cadena. Revisar la compatibilidad del instalador y repetir la auditoría antes de promover a estable.
