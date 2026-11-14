CLAUDE ARCHIVE — WINDOWS
========================

1. Extract this entire folder somewhere with free space (the archive can grow
   to a few GB once imported).
2. Double-click  "Start Claude Archive.bat".
3. Your browser opens at http://127.0.0.1:4173. Keep the small console window
   open while you use the app.
4. Click "Import & libraries", then "Choose files" and select the manifest plus
   all ZIP files from your Claude export. Or drag the whole set onto the page.

No installation is required: a Windows Node.js runtime is included in the
runtime\ folder. If Windows SmartScreen appears, choose "More info" →
"Run anyway".

Your data stays in this folder under libraries\. Nothing is uploaded anywhere.

To use it for another account, open Import & libraries and add another export.
To reset, delete the libraries\ folder and import again.

If the browser does not open, visit http://127.0.0.1:4173 manually.

Troubleshooting
- "Windows protected your PC": SmartScreen on node.exe; More info → Run anyway.
- Antivirus quarantines runtime\node.exe: restore it, or install Node.js 22.5+
  from https://nodejs.org and keep runtime\node.exe removed.
- Port already in use: the app automatically tries the next port; read the URL
  printed in the console window.
