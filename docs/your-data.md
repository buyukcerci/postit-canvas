# Your data

This page says where your notes and photos are, how to go back to an older copy, and how to export and import.

[Back to the README](../README.md)

## Where the notes are

The app keeps everything in its data folder. On Windows that is `%APPDATA%\app.postitcanvas.desktop`. It saves by itself, shortly after every change.

> **If you copy the data by hand, take both**, the file `board.json` and the folder `photos`. The file has the notes, but not the pictures. An [export](#export) has everything in one file.

## Going back to an older copy

The app keeps older copies of the notes by itself. To go back to one, use "Import an older copy" in the settings.

If the app does not open your notes at all, close it and put the copy in the place of `board.json`. The copies are in the folder `backups`.

If `board.json` is damaged or missing, the app opens the newest good copy and says so.

## Export

"Export" in the settings saves everything in one zip file at a place of your choice, as a safe copy or for another computer.

The zip file holds:

- `board.json` with the notes, groups, arrows, tags and "Recently deleted",
- the folder `photos` with the pictures in full quality.

The settings are not in it.

> **Before you give an export to somebody:** the pictures in it still have the date and often the place that the camera has written in them. [Photos](photos.md#what-the-camera-has-written) says more.

## Import

There are two buttons in the settings:

- **"Import"** opens such a zip file, or a plain notes file.
- **"Import an older copy"** starts in the folder with the copies that the app keeps by itself.

A plain notes file has no pictures in it: photos whose pictures are here already show them, the others are empty frames.

The app shows how many notes are in the file and when they were saved, and asks before it changes anything:

- **Add** keeps everything on the canvas and brings in what is missing.
- **Replace** removes everything that is there, also in "Recently deleted", and puts the content of the file in its place.

The app keeps a copy of the present notes first, for 30 days, and one Undo takes the import back.

### What Add skips and what it brings in

- A note with the same title, text and tags is skipped, and one that was changed comes in as a second note.
- A photo with the same picture and title is skipped too. A photo on a new note always comes with it.

### Where Add puts things

- Nothing is covered: when a place is taken, the added notes move together to a free one.
- A collapsed group that gets notes opens, and what is in its way moves aside until you collapse it again.
- An open group that has no room for its added notes moves with them to the nearest free place.

## What is in the data folder

| Name | What it holds |
| --- | --- |
| `board.json` | The notes and everything else on the canvas, but not the pictures |
| `photos\` | The pictures |
| `backups\` | Older copies of `board.json` |
| `board-damaged-….json` | A damaged file that the app found and put aside. It never deletes one |
| `settings.json` | The settings, such as the light or dark look |

### Pictures

- Do not rename the pictures: their names are made from their content. A photo whose picture is missing is shown as an empty frame.
- When the app starts, it removes pictures that nothing needs any more: neither the notes, nor "Recently deleted", nor one of the older copies.
- The small versions of the pictures that the canvas draws are in another folder, `%LOCALAPPDATA%\app.postitcanvas.desktop\previews`. The app makes them again when they are gone.

### How long older copies stay

- The ten newest stay, then one per hour for a day and one per day for a month.
- A copy made just before an import has a name that starts with `before-import-` and stays for 30 days, however many others there are.

### Older versions of the app

The file `board.json` has a format version. An older app does not open or change a file from a newer one.

### Another folder

The app can use [another data folder](development.md#another-data-folder), for example to try something out.
