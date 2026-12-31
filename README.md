<img src="src-tauri/icons/icon.svg" alt="Icon of Postit Canvas" width="96">

# Postit Canvas

[First steps](docs/first-steps.md) · [Writing notes](docs/writing-notes.md) · [The canvas](docs/canvas.md) · [Photos](docs/photos.md) · [Your data](docs/your-data.md) · [Development](docs/development.md)

A desktop app for your own notes: sticky notes on an endless canvas, with formatted text, photos, arrows and groups. It runs on your own computer only: no account, no sync, no network calls.

Developed and tested on Windows. There is no ready-made download, so you build the app yourself.

## Start

1. Install Git, Node.js 22 or newer, Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.
2. Get the project:

   ```sh
   git clone https://github.com/buyukcerci/postit-canvas.git
   cd postit-canvas
   ```

3. Build the app and its installer. If this stops with a linker error on Windows, see [Building on Windows](docs/development.md#building-on-windows).

   ```sh
   npm install
   npm run tauri build
   ```

4. Open the installer to install the app. It is in `src-tauri/target/release/bundle`, on Windows in the folder `nsis` there.
5. Start Postit Canvas, double-click the canvas and write your first note.

## Read more

- [First steps](docs/first-steps.md): notes, tags, arrows, groups, search, undo and getting deleted notes back, in about ten minutes
- [Writing notes](docs/writing-notes.md): headings, bold, italic and struck text, lists and checklists, with the finished look already while you write
- [The canvas](docs/canvas.md): copy and paste, also with other programs, groups that collapse to a small card, and the system tray
- [Photos](docs/photos.md): putting pictures on the canvas or on a note, and what the camera has written in them
- [Your data](docs/your-data.md): where your notes are, how to go back to an older copy, and export and import in one zip file
- [Development](docs/development.md): all commands, building on Windows, another data folder, and what the app is built with

## Licence

MIT, see [LICENSE](LICENSE).
