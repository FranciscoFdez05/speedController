[🇪🇸 Español](README.md) | [🇬🇧 English](README.en.md)

<p align="center">
  <img src="extension/icons/icon128.png" alt="speedController" width="128">
</p>

<h1 align="center">speedController</h1>

<p align="center">
  <a href="https://github.com/FranciscoFdez05/speedController/releases/latest"><img src="https://img.shields.io/github/v/release/FranciscoFdez05/speedController?label=version" alt="Version"></a>
  <img src="https://img.shields.io/badge/JavaScript-no%20dependencies-F7DF1E" alt="JavaScript, no dependencies">
  <img src="https://img.shields.io/badge/Manifest-V3-C2410C" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chromium-120%2B-4285F4" alt="Chromium 120 or later">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>

---

Extension for Chromium browsers that controls the speed of web video and audio, from 0.1x to 16x, with keyboard shortcuts and per-site memory.

<p align="center">
  <img src="docs/images/popup.png" alt="speedController popup with the speed set to 1.75x" width="340">
</p>

## ✨ Features ✨

- **From 0.1x to 16x**: use the popup's slider and quick buttons, or the keyboard without leaving the video.
- **Configurable shortcuts**: speed up, slow down, toggle the speed and jump 10 seconds. They stay out of the way while you type.
- **Per-site memory**: the speed is stored in the browser and reapplied when you come back. You can also use one speed for every site. Per-site changes made in incognito are never written to disk.
- **Automatic detection**: finds the page's `<video>` and `<audio>` elements, including those loaded later, in open shadow DOM and in iframes.
- **Discreet indicator**: shows the speed over the video for a few seconds, also in full screen, without blocking clicks.
- **Pitch correction**: voices don't get higher when you speed up. It can be turned off.
- **Badge**: the icon shows the tab's speed when it isn't 1x.
- **Minimal permissions**: it only asks for `storage`, plus access to pages to control their media. It makes no network requests.

## 🖥 Requirements

| To | You need |
|---|---|
| **Use it** | A browser based on Chromium 120 or later (Chrome, Edge, Brave, Vivaldi...) |
| **Run the tests** | Python 3.10 or later, with `requirements-dev.txt` |

## 📦 Installation guide ⚙

1. Download [**speedController.zip**](https://github.com/FranciscoFdez05/speedController/releases/latest/download/speedController.zip) and unzip it to a folder you won't delete: the browser loads the extension from there.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `speedController` folder, the one that contains `manifest.json`.
4. Reload any tabs that were already open.

### Updating

Download the new ZIP, replace the contents of the same folder, click the extension's reload button in `chrome://extensions` and reload your open tabs. Your settings are kept as long as the folder stays in the same place. Each version's changes are in the [CHANGELOG](CHANGELOG.md) (in Spanish).

### From source

```bash
git clone https://github.com/FranciscoFdez05/speedController.git
```

Follow the same steps, but choose the repository's `extension` folder.

## 📋 Usage guide 🕹

The extension's interface is in Spanish. The labels below are shown as they appear, with their translation.

### Shortcuts

| Key | Action |
|---|---|
| `D` | Speed up by 0.25x |
| `S` | Slow down by 0.25x |
| `R` | Back to 1x |
| `G` | Toggle between 1x and the last speed used |
| `Z` | Go back 10 seconds |
| `X` | Go forward 10 seconds |
| `V` | Show or hide the indicator |

Change them in **Atajos y opciones** (Shortcuts and options), at the bottom of the popup. They act on the visible video or audio that is playing. If there are several, the focused one is chosen, then the last one you clicked, and otherwise the largest. If no media is visible, the key reaches the page as usual.

### Popup

- **Velocidad** (Speed): applies to every video and audio in the tab.
- **Recordar velocidad en este sitio** (Remember speed on this site): on by default. Turning it off forgets the stored speed.
- **Desactivar en este sitio** (Disable on this site): sets the speed back to 1x and turns the shortcuts off on that site.

### Options

- **Corregir el tono** (Correct pitch): on by default.
- **Usar la misma velocidad en todos los sitios** (Use the same speed on every site): replaces the speed remembered for each site.

### Known limitations

- **Players that force their own speed**: the extension reapplies yours up to 5 times in a row. If the player insists, it gives way until you choose another speed or a new video loads.
- **The player's own speed menu**: while a speed other than 1x is set in the extension, the native menu has no effect. Press `R` to use it again.
- **Iframes**: shortcuts work in the focused frame. If the video is inside an iframe, click it first. The popup does control every frame, except those the browser closes to extensions.
- **DRM content**: some platforms limit the speed or fail when you jump within the video.
- **High speeds**: the browser may mute the audio at extreme speeds, and heavy videos may stutter.
- **Undetected media**: media in closed shadow DOM, media played without being inserted in the document, and sounds generated with Web Audio.
- **Hidden audio**: if the player doesn't show its `<audio>` element, shortcuts don't act on it. Use the popup.
- **Internal pages**: it doesn't work on `chrome://` pages or in the extension store.

## 🤝 Contributing 🤝

1. Fork the repository.
2. Create a branch: `git checkout -b feature/new-feature`.
3. Check that the tests pass. They load the extension in a real Chromium:

   ```bash
   python -m venv .venv
   source .venv/bin/activate    # On Windows: .venv\Scripts\activate
   pip install -r requirements-dev.txt
   playwright install chromium
   python -m pytest tests
   ```

4. Commit and open a Pull Request.

Icons are generated with `python scripts/generateIcons.py`, which has no dependencies.

## 📜 License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file.

---

Developed with ❤ by [Francisco](https://github.com/FranciscoFdez05)
