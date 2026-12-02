# PS3 Eye driver (bundled)

**PS3 Eye Windows Camera Enhanced 1.1.0** by Bassquake makes the PS3 Eye an ordinary Windows webcam
(and microphone) that Google Meet, Zoom and Rexy can all use at the same time.

| File | SHA-256 |
|---|---|
| `PS3EyeCamera-Setup-1.1.0.exe` (installer, unsigned) | `b1e08254c2c49a6cccef8442f1cc11fe0e2be27fe8d9eb2fa851a0c997ec17f3` (matches the GitHub release) |
| `PS3Eye-Windows-Camera-Enhanced-1.1.0-source.zip` (its source, tag 1.1.0) | `e83aa0277625489fce536df491059b8e53bab6cd893bdf0fbed9823f24cef834` |

- Upstream: https://github.com/Bassquake/PS3Eye-Windows-Camera-Enhanced/releases/tag/1.1.0
- Licence: GPL-2.0-or-later (see `LICENSE`); the source is included here as the GPL requires.
  It is installed as a separate program; Rexy does not link to it.
- Privacy check (2026-12-02): the source contains no network code, and none of the installed
  program files link a networking library. `install\secure.ps1` firewalls them anyway.
- It adds a scheduled task, "PS3 Eye Camera microphone fix", that runs as SYSTEM to restart the
  mic if it fails. Uninstall from Settings > Apps > PS3 Eye Camera.
