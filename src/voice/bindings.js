'use strict';

/**
 * Standard default voice command bindings.
 */
const DEFAULT_COMMAND_BINDINGS = Object.freeze({
    play: ['reproduce', 'reproducir', 'reproduceme', 'reproduced', 'pon', 'poner', 'ponme', 'toca', 'tocar', 'tocame', 'play'],
    play_next: [
        'reproduce despues', 'reproduce después',
        'pon despues', 'pon después',
        'toca despues', 'toca después',
        'pon a continuacion', 'pon a continuación',
        'añade a continuacion', 'añade a continuación',
        'agrega a continuacion', 'agrega a continuación',
        'añade despues', 'añade después',
        'agrega despues', 'agrega después',
        'siguiente cancion', 'play next',
    ],
    enqueue: ['agrega', 'agregar', 'agregame', 'añade', 'añadir', 'añademe', 'encola', 'encolar'],
    skip: ['siguiente', 'salta', 'saltar', 'pasa', 'pasar', 'skip', 'next'],
    pause: ['pausa', 'pausar', 'espera'],
    resume: ['continua', 'continuar', 'reanuda', 'reanudar', 'sigue', 'dale', 'resume'],
    stop: ['deten', 'detén', 'detener', 'apaga', 'apagar', 'stop'],
    previous: ['anterior', 'atras', 'atrás', 'regresa', 'volver'],
    shuffle: ['mezcla', 'mezclar', 'aleatorio', 'random', 'shuffle'],
    autoplay_on: [
        'activa autoplay', 'activa el autoplay', 'activa el modo autoplay', 'activa modo autoplay',
        'activa auto play', 'activa el auto play', 'activa el modo auto play', 'activa modo auto play',
        'enciende autoplay', 'enciende el autoplay', 'enciende el modo autoplay',
        'enciende auto play', 'enciende el auto play', 'enciende el modo auto play',
        'prende autoplay', 'prende el autoplay', 'prende el modo autoplay',
        'prende auto play', 'prende el auto play', 'prende el modo auto play',
        'activa la reproduccion automatica', 'activa reproduccion automatica',
        'enciende la reproduccion automatica', 'enciende reproduccion automatica',
        'autoplay on', 'autoplay activado',
    ],
    autoplay_off: [
        'desactiva autoplay', 'desactiva el autoplay', 'desactiva el modo autoplay', 'desactiva modo autoplay',
        'desactiva auto play', 'desactiva el auto play', 'desactiva el modo auto play', 'desactiva modo auto play',
        'apaga autoplay', 'apaga el autoplay', 'apaga el modo autoplay',
        'apaga auto play', 'apaga el auto play', 'apaga el modo auto play',
        'quita autoplay', 'quita el autoplay', 'quita el modo autoplay',
        'quita auto play', 'quita el auto play', 'quita el modo auto play',
        'desactiva la reproduccion automatica', 'desactiva reproduccion automatica',
        'apaga la reproduccion automatica', 'apaga reproduccion automatica',
        'autoplay off', 'autoplay desactivado',
    ],
    volume: ['volumen al', 'volumen a', 'volumen', 'sube el volumen a', 'baja el volumen a'],
    queue: ['cola', 'lista', 'fila', 'canciones'],
    track: ['que cancion esta sonando', 'que esta sonando', 'como se llama esta cancion', 'que suena'],
    artist: ['quien canta esto', 'quien canta', 'de quien es esta cancion'],
    remaining: ['cuanto falta para que termine', 'cuanto falta', 'cuanto queda'],
    similar: ['pon musica parecida a esta cancion', 'pon musica parecida', 'pon algo parecido'],
    radio: ['inicia una radio', 'crea una radio', 'pon una radio', 'inicia radio', 'pon radio'],
    dj: ['quiero', 'mezcla de', 'prepara una sesion de'],
    requester: ['quien puso', 'quien pidio'],
    hola_que_hace: [
        'hola que hace',
        'hola que haces',
        'hola ke hace',
        'hola ke haces',
        'ola que hace',
        'ola que haces',
        'ola k ase',
        'hola k ase',
        'ola k hace',
        'hola q hace',
        'hola q haces',
    ],
});

/**
 * Commands that expect an argument (e.g. song name, volume level).
 */
const COMMANDS_WITH_ARGUMENTS = new Set(['play', 'play_next', 'enqueue', 'volume', 'radio', 'dj']);

module.exports = { DEFAULT_COMMAND_BINDINGS, COMMANDS_WITH_ARGUMENTS };
