# Postit Canvas

Sticky notes on an endless canvas, as a small desktop app. It runs on your own computer only: no account, no sync, no network calls.

Developed and tested on Windows; the code avoids Windows-only parts so that macOS and Linux can follow.

## What it can do

- [Formatted text](docs/writing-notes.md): headings, bold, italic and struck text, lists and checklists in a note, with the finished look already while you write.
- [Copy and paste](docs/canvas.md#copy-and-paste): notes, photos and the arrows between them, and text to and from other programs.
- [Groups](docs/canvas.md#groups): collapse a group to a small card and open it again.
- [Photos](docs/photos.md): put pictures on the canvas or stick them to a note.
- [Export and import](docs/your-data.md#export): everything in one zip file, as a safe copy or for another computer.
- [System tray](docs/canvas.md#closing-the-window): the app stays there when you close the window. You can change that, and on Linux closing the window ends the app.

New to the app? [First steps](docs/first-steps.md) takes you through it in about ten minutes.

## Get it running

You need Node.js 22 or newer, Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system. Then, in the folder of the project:

```sh
npm install
npm run tauri build
```

This builds the release app and its installer in `src-tauri/target/release/bundle`, on Windows in the folder `nsis` there. Open the installer to install the app.

If the build stops with a linker error on Windows, see [Building on Windows](docs/development.md#building-on-windows).

While you work on the code, `npm run tauri dev` runs the app and reloads it. All commands are in [Development](docs/development.md).

## Where your notes are

The app keeps everything in its data folder, on Windows `%APPDATA%\app.postitcanvas.desktop`. If you copy the data by hand, take both `board.json` and the folder `photos`; [Your data](docs/your-data.md) says more, also how to go back to an older copy.

## All pages

| Page | What is in it |
| --- | --- |
| [First steps](docs/first-steps.md) | Notes, tags, arrows, groups, search, undo, getting deleted notes back |
| [Writing notes](docs/writing-notes.md) | Formats, buttons and keys, checklists |
| [The canvas](docs/canvas.md) | Copy and paste, groups, closing the window |
| [Photos](docs/photos.md) | Adding pictures, titles, photos on notes, what the camera has written in a picture |
| [Your data](docs/your-data.md) | The data folder, older copies, export and import |
| [Development](docs/development.md) | Commands, building on Windows, another data folder |

## Built with

[Tauri 2](https://tauri.app), React, [React Flow](https://reactflow.dev) and [CodeMirror](https://codemirror.net) (MIT licence), the text field of the notes.
