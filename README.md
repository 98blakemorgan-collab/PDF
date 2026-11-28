# Folio PDF

A desktop PDF editor for **macOS and Windows**. It edits, signs, organises and compresses PDFs. Everything runs on your own computer, and no files are uploaded anywhere.

## Features

| Area | What it does |
|---|---|
| **Edit** | Add text (sans, serif or mono, any size or colour). Draw freehand, highlight, draw rectangles, white-out or redact, and insert images. Move, resize, nudge with the arrow keys, duplicate or delete anything you add. |
| **Sign** | Draw, type or upload a signature. White backgrounds are removed automatically. Signatures are saved for next time. One click puts a signature or initials on **all pages**. You can also insert today's date. |
| **Organise** | Thumbnail sidebar plus a full-screen **Organise** grid. Drag pages to reorder them (multi-select with Ctrl/Cmd or Shift). Rotate, duplicate, delete, insert blank pages, insert other PDFs or images, and **extract** selected pages to a new PDF. |
| **Combine** | Open several PDFs at once, or drop files onto the window, to merge them. **Images to PDF** turns photos or scans into a PDF. |
| **Compress** | *Optimise* is lossless and keeps text selectable. *High quality*, *Balanced* and *Smallest* turn pages into images (150, 110 or 80 dpi), with optional greyscale. You see the new size before you save. |
| **General** | Undo and redo (150 steps), zoom (Ctrl/Cmd + scroll or pinch), fit to width, and a warning about unsaved changes. Works with "Open with…", double-clicking a PDF and drag-and-drop. Dark mode follows the system. |

### Keyboard shortcuts
`V` select · `T` text · `D` draw · `H` highlight · `R` rectangle · `W` white-out · `I` image · `S` sign · `Del` delete · arrows nudge (Shift = 10 pt) · `Esc` cancel
Ctrl/Cmd + `O` open · `S` save · `Shift+S` save as · `Z` undo · `Shift+Z`/`Y` redo · `G` organise · `E` extract · `=`/`-` zoom · `0` fit

## Get the installers (easiest: GitHub builds them for you)

You can't build a Mac app on Windows, or a Windows app on a Mac, without extra setup. GitHub can build both for free:

1. Create a free account at github.com and make a **new private repository**.
2. Upload this whole folder to the repository. On the repository page choose **Add file → Upload files** and drag in everything, including the hidden `.github` folder. (GitHub Desktop is the easiest way to include hidden folders.)
3. Open the **Actions** tab → **Build Folio PDF** → **Run workflow**. (The button only shows once `.github/workflows/build.yml` is on the repository's default branch. If you don't see it, check that the hidden `.github` folder was uploaded.)
4. After about 10 minutes, open the finished run and download:
   - **Folio-PDF-macOS**, which contains `Folio PDF-1.0.0-universal.dmg` (works on Intel and Apple Silicon Macs)
   - **Folio-PDF-Windows**, which contains `Folio PDF Setup 1.0.0.exe` (the installer, for both Intel/AMD and ARM PCs) and `Folio-PDF-Portable-1.0.0.exe` (runs without installing)

   The downloads are zip files; unzip them to get the installers.

To publish a version, push a tag such as `v1.0.1` and the same workflow runs automatically. Change `"version"` in `package.json` first so the file names match.

## Or build it on your own computer

Install [Node.js](https://nodejs.org) (LTS), then in this folder run:

```bash
npm install
npm start            # run the app straight away
npm run dist:mac     # on a Mac     → dist/*.dmg
npm run dist:win     # on Windows   → dist/*.exe
```

The first `npm install` downloads Electron (about 100 MB). The finished installers go in the `dist` folder.

## First launch (the app isn't code-signed)

Apple and Microsoft charge for signing certificates, so the first launch shows a warning:

- **Mac:** right-click the app → **Open** → **Open**. If macOS says the app "is damaged", run this once in Terminal:
  `xattr -cr "/Applications/Folio PDF.app"`
- **Windows:** on the SmartScreen popup click **More info → Run anyway**.

To make Folio PDF the default PDF app, use **Get Info → Open with → Change All** (Mac) or **Settings → Apps → Default apps** (Windows).

## Testing

`tests/reorder.test.js` opens the editor in Chromium (the engine the app runs on) and drags pages with Playwright's `locator.dragTo()`. It reorders pages in the sidebar and the Organise grid, drags two selected pages at once, checks undo and redo, then saves and checks the page order in the exported PDF.

```bash
npm install --no-save playwright
npx playwright install chromium
node tests/reorder.test.js
```

## Good to know

- Text you add is real PDF text, and the original page content keeps its quality. Exported files open in Acrobat, Preview, Chrome and so on.
- Folio adds new content on top of the page. It doesn't change text that's already in the PDF. To change existing text, white-out the old words and type over them.
- **White-out covers content visually only.** The original text is still in the file underneath. For a true redaction, run *Compress → High quality* afterwards. That turns each page into an image, so the hidden text is gone for good.
- Password-protected PDFs need the password removed before you open them.
- Fillable form fields still show but are not editable. Type over them with the Text tool.

## Project layout

```
main.js          Electron main process: window, menus, file dialogs, file associations
preload.js       Safe bridge between the UI and the OS
src/index.html   UI
src/styles.css
src/app.js       Editor: rendering (pdf.js), editing, signing, organising, export (pdf-lib), compression
src/vendor/      pdf.js 6.2 (Apache-2.0) and pdf-lib 1.17 (MIT), bundled so the app works offline
build/icon.png   App icon (electron-builder converts it to .icns and .ico)
.github/workflows/build.yml   Builds the Mac and Windows installers on GitHub
tests/           Browser test for page drag-reorder (Playwright)
```
