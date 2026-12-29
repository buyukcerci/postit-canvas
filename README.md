# Postit Canvas

Sticky notes on an endless canvas, as a small desktop app. It runs on your own computer only: no account, no sync, no network calls.

Built with [Tauri 2](https://tauri.app), React and [React Flow](https://reactflow.dev). Developed and tested on Windows; the code avoids Windows-only parts so that macOS and Linux can follow.

## What you need

- Node.js 22 or newer
- Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Installs the JavaScript packages, needed once |
| `npm run tauri dev` | Runs the app and reloads it while you edit |
| `npm test` | Runs every automated test once: type check, interface tests, Rust tests |
| `npm run check:window` | Windows only: opens the real app with an empty, temporary notes folder and clicks through it |
| `npm run tauri build` | Builds the release app and its installer |

On Windows the Microsoft linker fails on paths above 260 characters. If the build stops with a linker error, move the project to a shorter path or point `CARGO_TARGET_DIR` at a short folder.
