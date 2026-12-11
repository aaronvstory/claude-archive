# Claude Archive

A local desktop app (Electron) and web viewer for Claude account exports. Turn one or more Claude exports into fast, searchable libraries with a reader, projects, artifacts, memories, login history, cross-archive search, and multi-select exports with live word-count and file-size estimates.

Everything runs locally on your machine. No account, no cloud, no telemetry.

## Desktop app (Windows and macOS)

The Electron desktop app bundles its own runtime with built-in SQLite FTS5. All imported archives live in one central app library folder, so you can delete your original export ZIPs once imported.

### Run in development

```bash
npm install
npm start
```

### Build installable packages

Requirements: Node.js 22.13+ and npm.

- **Windows installer (`.exe` NSIS):**
  ```bash
  npm install
  npm run dist:win
  ```
  Output: `dist/Claude-Archive-Setup-<version>-x64.exe` (per-user installer with Start Menu and Desktop shortcuts).

- **macOS installer (`.dmg` + `.zip`):**
  Open this repo on your Mac and run:
  ```bash
  npm install
  npm run dist:mac
  ```
  Output: `dist/Claude-Archive-<version>-macOS-arm64.dmg` (plus `.zip` and `x64` builds).

### Unsigned install notes

- **macOS:** Builds are unsigned/ad-hoc. After dragging **Claude Archive.app** to `/Applications`, clear quarantine once with:
  ```bash
  xattr -dr com.apple.quarantine "/Applications/Claude Archive.app"
  ```
  Or right-click the app, pick **Open**, and confirm in **System Settings → Privacy & Security → Open Anyway**.
- **Windows:** If SmartScreen appears on the unsigned installer, click **More info → Run anyway**.

## What you can do

- **Switch between archives:** Use the archive switcher at the top of the sidebar (or click the archive name in the top bar, or press `Cmd/Ctrl+Shift+A`).
- **Search one or all archives together:** On the **Search** page, toggle **All** or pick any combination of installed archives. Results show an archive badge and open straight into the matching conversation, project, memory, or artifact.
- **Manage individual archives:** On **Import & libraries** (and in the archive switcher), see each archive's disk size, reveal its folder in **Finder** or **File Explorer**, or delete any archive individually.
- **Clear export size and word counts:** In the **Export** dialog, every option (**Thinking blocks**, **Tool calls & results**, **Attachments**, **Dates & metadata**) shows its live word count and file-size impact, alongside total words, estimated tokens, file/ZIP size, and savings compared to a full export.
- **Import raw exports or existing libraries:** Drop or pick `manifest-*.json` + ZIPs, an extracted export folder, or an older Claude Archive `libraries/<id>` folder.

## Browser / CLI mode (no Electron)

```bash
node server.mjs --open
node import.mjs /path/to/export-folder --name "My archive"
```

## Tests

```bash
npm test
```

## License

MIT. The vendored libraries (`marked`, `DOMPurify`, `highlight.js`) retain their own licenses.
