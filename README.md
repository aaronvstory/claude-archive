# Claude Archive

A polished, local viewer for a Claude account export. It turns the export's
conversation JSON into a fast, searchable library with a reader, projects,
artifacts, memories, a login history, and multi-select exports.

Everything runs on your machine. No account, no cloud, no build step.

**[Download the latest release](https://github.com/aaronvstory/claude-archive/releases/latest)**

## Quick start

### macOS (no install — use the all-in-one ZIP)

Download **`Claude-Archive-macOS-universal.zip`** from the latest release. It
contains Node.js runtimes for Apple Silicon and Intel, so nothing needs to be
installed.

1. Extract the ZIP somewhere with a few GB free.
2. Double-click **`Start Claude Archive.command`**.
3. The browser opens at `http://127.0.0.1:4173/`.
4. Go to **Import & libraries** and choose (or drag) the manifest + all ZIPs
   from the Claude export.

If macOS blocks the unsigned launcher the first time, right-click it → **Open**
(or allow it in System Settings → Privacy & Security). Keep the Terminal window
open while using the app.

### Windows (no install — use the all-in-one ZIP)

Download **`Claude-Archive-Windows-x64.zip`** (about 35 MB). It contains a
private Node.js runtime.

1. Extract the whole ZIP somewhere with a few GB free.
2. Double-click **`Start Claude Archive.bat`**.
3. The browser opens at `http://127.0.0.1:4173/`.
4. Go to **Import & libraries** and choose (or drag) the manifest + all ZIPs
   from the Claude export.

Keep the console window open while using the app. If SmartScreen appears, choose
**More info → Run anyway**.

### macOS / Linux / existing Node install (source)

Requirements: **Node.js 22.5 or newer** (uses the built-in `node:sqlite`).

1. Clone or unzip this repository.
2. Double-click **`run.command`** (macOS), run **`run.sh`** (Linux), or
   **`run.bat`** (Windows with Node installed).
3. The browser opens at `http://127.0.0.1:4173/`.
4. Go to **Import & libraries**, drop the manifest and all ZIPs from your Claude
   export, and press the import button that appears.

The first import of a 300 MB export takes about 20–60 seconds. After that,
opening the app is instant: the SQLite index and normalized conversations are
kept under `libraries/`.

### Import options

- **Manifest + ZIPs** — select everything Claude gave you. The manifest is read
  for metadata; the ZIPs carry the actual data.
- **ZIPs only** — works too; the importer identifies categories by filename.
- **Individual files** — loose `conversations.json`, `projects/*.json`,
  `memories/*.json`, `design_chats/*.json`, `users.json`, `login_history.json`
  and an `artifacts/` folder are all recognized.
- **Server folder path** — if the export is already extracted on this machine,
  give the import page (or the CLI) the path and skip uploading.

From a terminal:

```bash
node --experimental-sqlite import.mjs /path/to/export-folder --name "My archive"
node --experimental-sqlite import.mjs /path/to/conversations-000.zip
node --experimental-sqlite import.mjs .   # manifest + zips in the current folder
node --experimental-sqlite server.mjs --open   # open the viewer
```

Multiple imports become separate libraries; switch between them from the
sidebar footer or the Import page.

## What you can do

- **Browse** 1,500+ conversations in a virtualized, multi-select list. Sort by
  last updated, date, size, message count, or title; filter by year, attachments,
  pins, or a fuzzy title/content filter.
- **Read** with full Markdown, syntax-highlighted code, collapsible thinking,
  grouped tool calls and results, attachments, and in-conversation find.
- **Search** every message, project doc, memory file and artifact page with
  SQLite FTS5, BM25 ranking, typo correction and fuzzy vocabulary matching.
  `"quoted phrases"` work.
- **Export** any selection as Markdown, plain text, lossless JSON or standalone
  HTML — download a ZIP or copy straight to the clipboard. Every ZIP includes a
  manifest. A single conversation can be exported from its reader, and the
  reader, project and artifact pages each have a one-click **Copy Markdown**
  button for the entire item. Copy menus and the export sheet can omit every
  tool call and result with one click.
- **Inspect** projects and their knowledge documents, every artifact version in
  a sandboxed preview, memory files, and the account's login history. Artifact
  cards show live sandboxed previews of the real page, and the activity chart
  is year-scrollable with hover numbers and click-through month lists.
- Pin conversations, use `⌘K` / `Ctrl+K` for the command palette, switch between
  dark and light themes.

Keyboard: `⌘K` palette · `↑`/`↓` list navigation · `Space` select ·
`Enter` open · `/` focuses the list filter on the Conversations page.

## Optional desktop app (Electron)

The web app needs no dependencies. If you want a native window:

```bash
npm install
npm start
```

Electron starts the same local server and loads it in a window. `npm run web`
opens the plain browser version.

## How it works

```
export zips / folder
        │
        ▼
   import.mjs  ── normalizes conversations ──►  libraries/<id>/chats/*.json.gz
        │                                      libraries/<id>/artifacts/...
        │                                      libraries/<id>/index.db   (SQLite FTS5)
        ▼
   server.mjs  ── /api/search, /api/chat, /api/export, /api/import
        │
        ▼
     app/       ── vanilla ES modules, marked + DOMPurify + highlight.js
```

- Conversations are streamed out of the large JSON array, normalized once, and
  gzip-compressed individually. The browser only downloads the chat you open.
- Search text lives in SQLite; the UI never loads a 250 MB JSON file.
- A token table next to the FTS index powers typo suggestions; unknown words are
  matched against the vocabulary with bounded edit distance.
- Imports are atomic: build into a temporary directory, then rename.
- Artifacts are copied into the library and served lazily; previews are sandboxed.

### Privacy

The server binds to `127.0.0.1` and has no authentication, so it is for local
use. Artifact HTML can load its own external assets (fonts, scripts) when
previewed; everything else is local.

## Project layout

```
app/                 frontend (index.html, styles.css, views/, vendor libs)
runtime/             Windows all-in-one ZIP only: bundled node.exe
lib/importer.mjs     export parser, normalizer, SQLite index builder
lib/search.mjs       FTS5 + fuzzy search engine
lib/export.mjs       Markdown / text / JSON / HTML / ZIP export builders
lib/zip.mjs          zero-dependency ZIP reader + writer
server.mjs           HTTP server, APIs, static files
import.mjs           CLI importer
libraries/           generated libraries (safe to delete; re-import to rebuild)
uploads/             temporary import uploads
```

## Troubleshooting

- **"Cannot reach the archive server"** — start it with `node --experimental-sqlite server.mjs --open`
  and keep the terminal open.
- **Node version error** — install Node 22.5+; check with `node -v`.
- **Port in use** — the server automatically tries 4174, 4175, etc. and prints
  the actual URL.
- **Rebuild a library** — delete its folder under `libraries/` and import again.
- **A manifest alone doesn't import** — include the ZIP files; the manifest only
  lists their names.
- **Windows** — `unzip` support is built in; no external tools required.

## License

MIT. The vendored libraries (`marked`, `DOMPurify`, `highlight.js`) retain their
own licenses.
