# Development

[Start](../README.md) · [First steps](first-steps.md) · [Writing notes](writing-notes.md) · [The canvas](canvas.md) · [Photos](photos.md) · [Your data](your-data.md) · **Development**

This page is about running, testing and building the app from its code.

## What you need

- Node.js 22 or newer
- Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system

## Running, testing and building

| Command | What it does |
| --- | --- |
| `npm install` | Installs the JavaScript packages, needed once |
| `npm run tauri dev` | Runs the app and reloads it while you edit |
| `npm test` | Runs every automated test once: type check, interface tests, Rust tests |
| `npm run tauri build` | Builds the release app and its installer, on Windows in `src-tauri/target/release/bundle/nsis` |

## Built with

[Tauri 2](https://tauri.app), React, [React Flow](https://reactflow.dev) and [CodeMirror](https://codemirror.net) (MIT licence), the text field of the notes.

The code avoids Windows-only parts so that macOS and Linux can follow.

## Another data folder

Set `POSTIT_CANVAS_DATA_DIR` to use another folder, for example to try something out without touching [your notes](your-data.md#where-the-notes-are). The small versions of the pictures are then in that folder too.

## Building on Windows

On Windows the Microsoft linker fails on paths above 260 characters. If the build stops with a linker error, move the project to a shorter path or point `CARGO_TARGET_DIR` at a short folder.

## The icon

The pictures are in `src-tauri/icons`.

- **Never run `tauri icon` on them.** The 16, 20, 24 and 32 pixel pictures in `icon.ico` are drawn separately, and the command would replace them.
- A build can keep the old icon when only these files have changed. Update the modified time of `src-tauri/build.rs`, and the next build takes the new one.

## Checking and measuring the real app

These commands work on Windows only.

### `npm run check:window`

Runs the real app out of sight with an empty, temporary notes folder and clicks through it. With `-- --visible` it opens on the screen and a click on the tray icon is checked too.

### `npm run measure`

Measures the time between frames with 1,000 notes in the release app, in a visible window.

### `node scripts/measure-photos.mjs`

Measures the release app out of sight with 500 photos of 12 megapixels. Run it after `npm run tauri build -- --no-bundle`. For a few minutes it needs about 2 GB on the disk.
