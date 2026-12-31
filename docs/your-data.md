# Your data

[Start](../README.md) · [First steps](first-steps.md) · [Writing notes](writing-notes.md) · [The canvas](canvas.md) · [Photos](photos.md) · **Your data** · [Development](development.md)

This page says where your notes and photos are, how to go back to an older copy, and how to export and import.

## Where the notes are

The app keeps everything in its data folder. On Windows that is `%APPDATA%\app.postitcanvas.desktop`. It saves by itself, shortly after every change.

> **If you copy the data by hand, take both**, the file `board.json` and the folder `photos`. The file has the notes, but not the pictures. An [export](#export) has everything in one file.

## Going back to an older copy

The app keeps older copies of the notes by itself. To go back to one, use "Import an older copy" in the settings.

If `board.json` is damaged or missing, the app opens the newest good copy and says so.

### If the app does not open your notes at all

When it says that a newer version has saved them, the notes are fine: install the newer version. Otherwise:

1. Click "Try again". Another program may only have been using the file.
2. If that does not help, close the window. As long as the notes are not open, this ends the app.
3. **Copy the whole data folder to another place and keep it.** It has the newest notes and all pictures.
4. In the data folder, rename `board.json`, for example to `old-board.json`.
5. Start the app. It opens the newest good copy and says so. For an older one, use "Import an older copy".

If it still does not open your notes, close it, rename the folder `backups` too and start it again. It then starts empty.

Your notes are not lost when the app starts empty: the copy of the folder has everything. To get the newest notes back from it:

1. **With the app open**, copy the pictures from its folder `photos` into the one in the data folder.
2. Keep the app open until the import is through. Otherwise its next start removes these pictures again, because no note needs them yet.
3. Open the `board.json` of the copy with "Import" in the settings and choose "Replace". "Add" would bring in changed notes a second time.

## Getting back a deleted note or photo

Deleted notes and photos stay in "Recently deleted" for 30 days. After that the app removes them. [First steps](first-steps.md#delete-and-get-back) shows how to restore them.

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
| `settings-damaged-….json` | Settings that the app could not understand and put aside. It never deletes them |

### Pictures

- Do not rename the pictures: their names are made from their content. A photo whose picture is missing is shown as an empty frame.
- When the app starts, it removes pictures that nothing needs any more: neither the notes, nor "Recently deleted", nor one of the older copies, nor a damaged file that it put aside. In the first 30 days after it put one aside, it removes no pictures at all.
- The small versions of the pictures that the canvas draws are in another folder, `%LOCALAPPDATA%\app.postitcanvas.desktop\previews`. The app makes them again when they are gone.

### How long older copies stay

- The ten newest stay, then one per hour for a day and one per day for a month.
- A copy made just before an import has a name that starts with `before-import-` and stays for 30 days, however many others there are.

### Older versions of the app

The file `board.json` has a format version. An older app does not open or change a file from a newer one.

### Another folder

The app can use [another data folder](development.md#another-data-folder), for example to try something out.
