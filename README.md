# Kıyı Şehri

**Kıyı Şehri** is a small, browser-based 3D driving and exploration game built with Three.js and WebGPU. Explore a fictional coastal district, drive around the neighborhood, and look for three lost tapes.

This is an independent learning project. It is not affiliated with, endorsed by, or part of Rockstar Games or the Grand Theft Auto series.

## Play locally

Requirements:

- Node.js 18 or newer
- A recent browser with WebGPU enabled (for example, current Chrome or Edge)
- Internet access to load Three.js from jsDelivr

On Windows, double-click `OYUNU_AC.bat`. It starts the local server and opens the game. Or run:

```sh
node serve.mjs --open
```

Then visit <http://127.0.0.1:8765>. To stop the server, press `Ctrl+C` in the terminal.

## Controls

| Input | Action |
| --- | --- |
| W / A / S / D | Move |
| E | Enter or interact |
| Shift | Run |
| Space | Brake |
| Drag mouse | Rotate camera |

The game starts after its assets load. WebGPU support and performance depend on your browser, graphics driver, and device.

## Project layout

- `index.html` — page structure, styles, and Three.js import map
- `game.mjs` — rendering, world, input, and game logic
- `serve.mjs` — local static server
- `assets/models/` — Kenney 3D models and the asset license notices

## Assets and credits

The included low-poly models come from Kenney's Car Kit, City Kit Commercial, City Kit Roads, Blocky Characters, and Nature Kit. Their source license notices are included under `assets/models/`. Kenney's asset packs are CC0; see each included notice for attribution and license details.

Three.js is loaded at runtime from jsDelivr, so the first load requires internet access. The source project currently has no separate license for its original code; see the repository's license status before reusing that code.

## Current scope and limitations

This is an early prototype, not a full-scale open-world game. It has one district and one short collection objective. It has not yet established a release cadence, external contributor base, or evidence of broad adoption. Issues and pull requests are welcome; please include clear reproduction steps for bugs.

## Development

There is no build step or package manager setup yet. Serve the project through `serve.mjs` rather than opening `index.html` directly, since ES modules and WebGPU need a local or secure origin.

Before opening a pull request, please run:

```sh
node --check game.mjs
node --check serve.mjs
```

Then launch the local server and check the affected gameplay in a WebGPU-capable browser.

## Türkçe

Kıyı Şehri, Three.js ve WebGPU ile yapılmış küçük bir tarayıcı tabanlı 3B sürüş ve keşif oyunudur. Kurgusal bir sahil mahallesinde dolaş, araç kullan ve kayıp üç kaseti bul.

Windows'ta `OYUNU_AC.bat` dosyasına çift tıklayabilir veya `node serve.mjs --open` çalıştırabilirsin. Oyun `http://127.0.0.1:8765` adresinde açılır. Kontroller: hareket için WASD, etkileşim/araca binmek için E, koşmak için Shift, fren için Space; kamerayı fareyle sürükle.
