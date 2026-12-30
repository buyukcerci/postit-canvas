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
| `npm run check:window` | Windows only: runs the real app out of sight with an empty, temporary notes folder and clicks through it. With `-- --visible` it opens on the screen and a click on the tray icon is checked too |
| `npm run measure` | Windows only: measures the time between frames with 1,000 notes in the release app, in a visible window |
| `node scripts/measure-photos.mjs` | Windows only, after `npm run tauri build -- --no-bundle`: measures the release app out of sight with 500 photos of 12 megapixels. For a few minutes it needs about 2 GB on the disk |
| `npm run tauri build` | Builds the release app and its installer, on Windows in `src-tauri/target/release/bundle/nsis` |

## Formatted text

The text of a note can have six formats, written with a few signs of Markdown:

| Write | To get |
| --- | --- |
| `# text` at the start of a line, also `##` and `###` | a heading |
| `**text**` | bold text |
| `*text*` or `_text_` | italic text, around whole words only |
| `~~text~~` | struck text |
| `- item` or `* item` | a list |
| `- [ ] item` and `- [x] item` | a checklist |

You do not have to type the signs. While you write the text of a note, a bar at the bottom of the window has a button for each format; a second click takes the format away. Ctrl+B and Ctrl+I do the same for bold and italic. Without a selection they work on the word at the cursor; at the end of a formatted text they end the format, so that you can write on without it. Enter in the middle or at the end of a formatted text goes on with the format on the next line. When nothing is written there, a second Enter ends the format. Enter in a list starts the next item, and Enter in an empty item ends the list.

Click the box of a checklist item to tick or untick it. The note does not have to be open or selected.

The signs are visible while you write, and the note shows the finished look afterwards. Everything else, such as links, HTML and numbered lines, is shown as it was typed. The notes file holds the text with its signs, so nothing changes in it. Titles and tags are plain text.

## Copy and paste

Ctrl+C copies the selected notes and photos, and each Ctrl+V adds a copy at the mouse, or in the middle of the view when the mouse is not over the canvas. A note brings its text, its tags and the photos on it, and arrows come along when both of their ends are copied. The copy is what was there at the time of Ctrl+C, also when you change or delete the original afterwards. Groups are not copied, only the notes and photos that you select in them.

A paste works like putting the things down there by hand: in a group they join it, and a photo on a note sticks to it. When a copy would hide a note or photo of its kind almost completely, it is shifted a little to the right and down. When a photo would hide a pasted note, the note goes next to the photo.

Text goes both ways between the notes and other programs. In Word, for example, a copied note is its title and its text, with the signs of the formats and without the tags. Text from another program becomes one note: a first line of up to 80 characters is the title. When a program gives a text together with a picture of it, as Excel does, the text is pasted.

## Groups

A group can be collapsed to a small card. When you open it again, everything in its way moves aside to the nearest free place, and goes back when you collapse the group. What you have moved in the meantime stays where you put it. After a restart of the app things stay where they are.

## Photos

Drop pictures from the Explorer on the canvas, paste a copied one at the mouse with Ctrl+V, or choose files with the button beside "New note". JPG, PNG, WebP and GIF work, up to 100 MB each. What a file is, its content decides and not its name.

- A photo shows all of the picture. Pull its lower right corner to change the size. A double-click on the picture shows it large in full quality, and Esc or a click closes it.
- Double-click the lower border to write a title. The search finds photos by their titles.
- Drop a photo on a note and it sticks there: it is moved, grouped, deleted and put back together with the note. Drag it off to free it again.
- Photos can be in groups and have arrows, like notes.

The app keeps a copy of each picture just as it is, so the original file can be moved or deleted. That includes what the camera has written in it, such as the date and often the place where it was taken. This is also in every export, so think of it before you give an export to somebody.

## Where the notes are

The app keeps everything in its data folder. On Windows that is `%APPDATA%\app.postitcanvas.desktop`. It saves by itself, shortly after every change.

- `board.json` holds the notes and everything else on the canvas, but not the pictures.
- `photos\` holds the pictures. **If you copy the data by hand, take both**, the file and this folder. Do not rename the pictures: their names are made from their content. A photo whose picture is missing is shown as an empty frame. An export has everything in one file.
- When the app starts, it removes pictures that nothing needs any more: neither the notes, nor "Recently deleted", nor one of the older copies.

- `backups\` holds older copies of `board.json`: the ten newest, then one per hour for a day and one per day for a month. A copy made just before an import has a name that starts with `before-import-` and stays for 30 days, however many others there are. If `board.json` is damaged or missing, the app opens the newest good copy and says so.
- `board-damaged-….json` is a damaged file that the app found and put aside. It never deletes one.
- To go back to an older copy, use "Import an older copy" in the settings. If the app does not open your notes at all, close it and put the copy in the place of `board.json`.
- The settings, such as the light or dark look, are in a file of their own, `settings.json`.
- The file `board.json` has a format version. An older app does not open or change a file from a newer one.

The small versions of the pictures that the canvas draws are in `%LOCALAPPDATA%\app.postitcanvas.desktop\previews`. The app makes them again when they are gone.

Set `POSTIT_CANVAS_DATA_DIR` to use another folder, for example to try something out without touching your notes.

## Export and import

"Export" in the settings saves everything in one zip file at a place of your choice, as a safe copy or for another computer. The zip file holds `board.json` with the notes, groups, arrows, tags and "Recently deleted", and the folder `photos` with the pictures in full quality. The settings are not in it.

"Import" opens such a zip file, or a plain notes file. A plain notes file has no pictures in it: photos whose pictures are here already show them, the others are empty frames. "Import an older copy" starts in the folder with the copies that the app keeps by itself. The app shows how many notes are in the file and when they were saved, and asks before it changes anything:

- Add keeps everything on the canvas and brings in what is missing. A note with the same title, text and tags is skipped, and one that was changed comes in as a second note. A photo with the same picture and title is skipped too. A photo on a new note always comes with it. Nothing is covered: when a place is taken, the added notes move together to a free one. A collapsed group that gets notes opens, and what is in its way moves aside until you collapse it again. An open group that has no room for its added notes moves with them to the nearest free place.
- Replace puts them in the place of everything that is there, also in "Recently deleted".

The app keeps a copy of the present notes first, for 30 days, and one Undo takes the import back.

## Closing the window

The close button hides the window and the app stays in the system tray. Click the icon to bring the window back; its menu has "Open" and "Quit". In the settings the close button can be made to end the app instead. Starting the app a second time shows the window that is already there.

While photos are being added, quitting waits until they are on the canvas. The window shows this, and there you can also stay or close without them.

On Linux the close button always ends the app, because many desktops there show no tray icons.

## Building on Windows

On Windows the Microsoft linker fails on paths above 260 characters. If the build stops with a linker error, move the project to a shorter path or point `CARGO_TARGET_DIR` at a short folder.
