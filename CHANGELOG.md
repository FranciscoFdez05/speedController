# Changelog

El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y las versiones, [SemVer](https://semver.org/lang/es/).
El workflow `release.yml` usa la sección de cada versión como notas de la release.

## [0.8.0] - 2026-12-15

Primera versión pública.

### Añadido
- Velocidad de 0.1x a 16x en los `<video>` y `<audio>` de la página, también en iframes, en shadow DOM abiertos y cuando se añaden más tarde.
- Atajos configurables para acelerar, frenar, volver a 1x, alternar velocidad, saltar 10 segundos y mostrar el indicador. No se disparan al escribir.
- Popup con slider, botones rápidos (de 0.5x a 4x) e interruptores para recordar la velocidad o desactivar la extensión en el sitio.
- Velocidad recordada por sitio, con opción de usar la misma en todos. Los cambios por sitio hechos en incógnito no se guardan en disco.
- Indicador sobre el vídeo, también en pantalla completa, que no bloquea los clics.
- Corrección de tono, activada por defecto.
- Velocidad en el icono cuando no es 1x.
- Reaplicación de la velocidad si el reproductor la cambia, con un límite de intentos.
- Tema claro y oscuro automáticos.

### Problemas conocidos
- Los atajos solo actúan en el marco que tiene el foco: si el vídeo está en un iframe, hay que hacer clic en él primero.
- Los atajos no actúan sobre los `<audio>` que la página no muestra. El popup sí.
- Con una velocidad distinta de 1x, el menú de velocidad del reproductor no tiene efecto hasta volver a 1x.
