CLAUDE ARCHIVE — macOS
======================

1. Extract this entire folder somewhere with a few GB free.
2. Double-click "Start Claude Archive.command".
3. Your browser opens at http://127.0.0.1:4173. Keep the Terminal window
   open while you use the app.
4. Click "Import & libraries", then "Choose files" and select the manifest plus
   all ZIP files from your Claude export. Or drag the whole set onto the page.

No installation is required: Node.js runtimes for Apple Silicon and Intel are
included in the runtime/ folder.

If macOS blocks the launcher the first time:
  - Right-click "Start Claude Archive.command" → Open → Open.
  - Or run:  bash run.command
  - Or allow it under System Settings → Privacy & Security.

Your data stays in this folder under libraries/. Nothing is uploaded anywhere.

To use it for another account, open Import & libraries and add another export.
To reset, delete the libraries/ folder and import again.

If the browser does not open, visit http://127.0.0.1:4173 manually.

Troubleshooting
- "Node.js 22.5+ is required": make sure the runtime/ folder was extracted
  with the rest of the ZIP.
- Port already in use: the app automatically tries the next port; read the URL
  printed in the Terminal window.
