[🇪🇸 Español](README.md) | [🇬🇧 English](README.en.md)

<p align="center">
  <img src="extension/icons/icon128.png" alt="speedController" width="128">
</p>

<h1 align="center">speedController</h1>

<p align="center">
  <a href="https://github.com/FranciscoFdez05/speedController/releases/latest"><img src="https://img.shields.io/github/v/release/FranciscoFdez05/speedController?label=versi%C3%B3n" alt="Versión"></a>
  <img src="https://img.shields.io/badge/JavaScript-sin%20dependencias-F7DF1E" alt="JavaScript sin dependencias">
  <img src="https://img.shields.io/badge/Manifest-V3-C2410C" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chromium-120%2B-4285F4" alt="Chromium 120 o superior">
  <a href="LICENSE"><img src="https://img.shields.io/badge/Licencia-MIT-blue" alt="Licencia MIT"></a>
</p>

---

Extensión para navegadores Chromium que controla la velocidad de los vídeos y audios de la web, de 0.1x a 16x, con atajos de teclado y memoria por sitio.

<p align="center">
  <img src="docs/images/popup.png" alt="Popup de speedController con la velocidad a 1.75x" width="340">
</p>

## ✨ Características ✨

- **De 0.1x a 16x**: con el slider y los botones rápidos del popup, o desde el teclado sin salir del vídeo.
- **Atajos configurables**: acelerar, frenar, alternar velocidad y saltar 10 segundos. No se disparan mientras escribes.
- **Memoria por sitio**: la velocidad se guarda en el navegador y se reaplica al volver. También puedes usar la misma en todos los sitios. Lo que cambias por sitio en incógnito no se guarda en disco.
- **Detección automática**: encuentra los `<video>` y `<audio>` de la página, los que se cargan después, los de shadow DOM abiertos y los de iframes.
- **Indicador discreto**: muestra la velocidad sobre el vídeo unos segundos, también en pantalla completa, sin bloquear los clics.
- **Corrección de tono**: las voces no suenan más agudas al acelerar. Se puede desactivar.
- **Badge**: el icono muestra la velocidad de la pestaña cuando no es 1x.
- **Permisos mínimos**: solo pide `storage`, además del acceso a las páginas para controlar sus medios. No hace peticiones de red.

## 🖥 Requisitos

| Para | Necesitas |
|---|---|
| **Usarla** | Un navegador basado en Chromium 120 o superior (Chrome, Edge, Brave, Vivaldi...) |
| **Ejecutar los tests** | Python 3.10 o superior, con `requirements-dev.txt` |

## 📦 Guía de instalación ⚙

1. Descarga [**speedController.zip**](https://github.com/FranciscoFdez05/speedController/releases/latest/download/speedController.zip) y descomprímelo en una carpeta que no vayas a borrar: el navegador carga la extensión desde ahí.
2. Abre `chrome://extensions` y activa el **Modo de desarrollador**.
3. Pulsa **Cargar descomprimida** y elige la carpeta `speedController`, la que contiene `manifest.json`.
4. Recarga las pestañas que ya tenías abiertas.

### Actualizar

Descarga el ZIP nuevo, sustituye el contenido de la misma carpeta, pulsa el botón de recargar de la extensión en `chrome://extensions` y recarga las pestañas abiertas. Si no cambias la carpeta de sitio, los ajustes guardados se conservan. Los cambios de cada versión están en el [CHANGELOG](CHANGELOG.md).

### Desde el código fuente

```bash
git clone https://github.com/FranciscoFdez05/speedController.git
```

Sigue los mismos pasos, pero elige la carpeta `extension` del repositorio.

## 📋 Guía de uso 🕹

### Atajos

| Tecla | Acción |
|---|---|
| `D` | Acelerar 0.25x |
| `S` | Frenar 0.25x |
| `R` | Volver a 1x |
| `G` | Alternar entre 1x y la última velocidad usada |
| `Z` | Retroceder 10 segundos |
| `X` | Avanzar 10 segundos |
| `V` | Mostrar u ocultar el indicador |

Se cambian en **Atajos y opciones**, al final del popup. Actúan sobre el vídeo o audio visible que se está reproduciendo. Si hay varios, se elige el que tiene el foco, después el último en el que hiciste clic y, si no, el más grande. Sin ningún medio visible, la tecla llega a la página con normalidad.

### Popup

- **Velocidad**: se aplica a todos los vídeos y audios de la pestaña.
- **Recordar velocidad en este sitio**: activado por defecto. Al desactivarlo se olvida la velocidad guardada.
- **Desactivar en este sitio**: devuelve la velocidad a 1x y apaga los atajos en ese sitio.

### Opciones

- **Corregir el tono**: activado por defecto.
- **Usar la misma velocidad en todos los sitios**: sustituye a la velocidad recordada de cada sitio.

### Limitaciones conocidas

- **Reproductores que fuerzan su velocidad**: la extensión la reaplica hasta 5 veces seguidas. Si el reproductor insiste, cede hasta que elijas otra velocidad o se cargue otro vídeo.
- **Menú de velocidad del reproductor**: con una velocidad distinta de 1x elegida en la extensión, el menú nativo no tiene efecto. Pulsa `R` para volver a usarlo.
- **Iframes**: los atajos actúan en el marco que tiene el foco. Si el vídeo está en un iframe, haz clic en él primero. El popup sí controla todos los marcos, salvo los que el navegador veta a las extensiones.
- **Contenido con DRM**: algunas plataformas limitan la velocidad o fallan al saltar en el vídeo.
- **Velocidades altas**: el navegador puede silenciar el audio en velocidades extremas, y los vídeos pesados pueden ir a saltos.
- **Medios no detectados**: los de shadow DOM cerrados, los que la página reproduce sin insertarlos en el documento y los sonidos generados con Web Audio.
- **Audios ocultos**: si el reproductor no muestra el elemento `<audio>`, los atajos no actúan. Usa el popup.
- **Páginas internas**: no funciona en `chrome://` ni en la tienda de extensiones.

## 🤝 Contribuciones 🤝

1. Haz un fork del repositorio.
2. Crea una rama: `git checkout -b feature/nueva-funcionalidad`.
3. Comprueba que los tests pasan. Cargan la extensión en un Chromium real:

   ```bash
   python -m venv .venv
   source .venv/bin/activate    # En Windows: .venv\Scripts\activate
   pip install -r requirements-dev.txt
   playwright install chromium
   python -m pytest tests
   ```

4. Haz commit y abre un Pull Request.

Los iconos se generan con `python scripts/generateIcons.py`, sin dependencias.

## 📜 Licencia

Este proyecto está bajo la licencia MIT. Consulta el archivo [LICENSE](LICENSE).

---

Developed with ❤ by [Francisco](https://github.com/FranciscoFdez05)
