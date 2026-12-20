# Fase 11 · Soundboard y TTS

## Uso desde el panel

- La estrella de cada sonido lo añade a Favoritos sin activar la reproducción. La vista Recientes filtra los 24 sonidos con fecha de uso más reciente del catálogo. Ambas vistas admiten búsqueda y categorías.
- En Añadir sonido, selecciona un video de YouTube y delimita un tramo de 1 a 30 segundos. El selector Efecto ofrece eco, reverberación, distorsión, dos velocidades, dos tonos, refuerzo de graves, teléfono y robot. El botón Original conserva la selección temporal y quita el efecto. Se aplica un ajuste por clip.
- El servidor de música genera la vista previa y el archivo que recibe Ignite Sound. FFmpeg aplica el efecto antes de normalizar y limita la salida a 30 segundos. Si el servicio instalado no confirma el efecto seleccionado, el panel avisa y no guarda una copia sin procesar. El bot de sonido mantiene su procesamiento habitual al subir el archivo.
- En Voz y TTS, abre Diccionario de pronunciación. Se admiten hasta 60 entradas. Las frases largas tienen prioridad sobre las palabras que contienen. La sustitución ignora diferencias de mayúsculas y no se encadena. El texto original queda en el editor y el historial. La vista previa y el envío al canal utilizan la pronunciación, con un máximo de 300 caracteres después de sustituir.
- El navegador guarda favoritos y diccionario por cuenta. Estas preferencias no se sincronizan entre dispositivos. El diccionario se aplica al sintetizador web y a sus frases guardadas.

## Sonidos de entrada y salida

1. Un miembro con permiso de gestionar el servidor abre **Entrada y salida → Reglas del servidor**, activa la función y guarda. La configuración inicial es desactivada, 3 segundos por sonido y 60 segundos entre activaciones de cada usuario. Los límites ajustables son 1–10 y 15–600 segundos respectivamente.
2. Cada usuario elige voluntariamente uno o dos sonidos con archivo disponible. Puede escucharlos en su navegador antes de guardar y seleccionar **Sin sonido** para dejar de usarlos. El volumen inicial es 60 %.
3. Ignite Sound debe estar conectado y libre en ese canal, con al menos un oyente humano. Se omite el evento si hay otro bot sin silenciar, si está ocupada la cola o si el usuario vuelve a cambiar de canal antes de empezar el sonido. El intervalo mínimo compartido por el servidor es de 5 segundos. No se mueve al bot ni se interrumpe la reproducción en curso.
4. Las preferencias se guardan por usuario y servidor en el almacenamiento local de Ignite Sound. El panel verifica la sesión de Discord y el bot comprueba la pertenencia al servidor y los permisos. Las reglas del servidor se guardan por separado de la selección personal.

## Verificación

En Ignite Music ejecutar `node --test test/soundboard-clips.test.js`. En Ignite Sound ejecutar `node --test test/cues.test.js`. En el panel ejecutar `npm test` y `npm run test:e2e -- e2e/soundboard-phase11.spec.ts --workers=1`.

Las pruebas automáticas de voz usan dobles de Discord. Para validar la experiencia real, conectar Ignite Sound en un canal de pruebas con un oyente, activar las reglas, guardar dos sonidos distintos y entrar y salir respetando el tiempo de espera. Comprobar que una vuelta inmediata, un cambio de micrófono y un TTS en curso no disparen otro sonido. Desactivar las reglas al terminar si estaban apagadas.
