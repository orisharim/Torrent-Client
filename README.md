# Torrent Client — Desktop GUI

Desktop front end for the Torrent Client. Built with **React 19 + TypeScript + Vite + Tailwind**, wrapped as a native app with **Tauri 2**.

All torrent logic lives in the separate **Flask backend**. The GUI talks to it over HTTP. The Rust/Tauri layer only provides the native window and the file/folder picker dialogs.

```
┌──────────────────────────┐   HTTP (fetch)   ┌──────────────────┐
│  React GUI (Tauri window)│ ───────────────▶│  Flask API :5000 │ ──▶ torrent engine
└──────────────────────────┘                  └──────────────────┘
```

---

## Running

**Requirements:** Node 22+, Rust toolchain (for Tauri), and the Flask backend running on `localhost:5000`.

### Quick start (just press the run script)

Start the Flask backend first, then run the script for your OS:

| OS | Action |
|---|---|
| Windows | Double-click `run.bat` |
| Linux / macOS | Run `./run.sh` |

The script does everything for you: checks that Node and Rust are installed, creates `.env` from `.env.example` if missing, installs npm dependencies, and launches the desktop app (`npm run tauri dev`).

Start the Flask backend before launching the GUI, otherwise the torrent list will stay empty.

### Manual commands (optional)

```bash
npm install
cp .env.example .env        # sets VITE_APP_BASE_URL (default http://localhost:5000/)
npm run tauri dev           # desktop app with hot reload
npm run dev                 # browser only (native file pickers won't work)
npm run tauri build         # production desktop bundle (see Known issues first)
```

---

## Project structure

```
src/
├── main.tsx                 Mounts the app inside Theme → Torrent → UI providers
├── App.tsx                  Root layout
├── services/
│   ├── backend.ts           API base URL + encodePath helper
│   ├── preferences.ts       Frontend-only prefs in localStorage (start on add, hover card)
│   └── types.ts             Shared types (TorrentStatus, settings)
├── hooks/
│   ├── useTorrent.ts        All torrent API calls, polling, optimistic status updates
│   ├── useSettings.ts       Load/save global settings
│   └── useOnline.ts         Tracks network connectivity
├── context/
│   ├── ThemeContext.tsx     Light / Dark / System theme, saved in localStorage
│   ├── TorrentContext.tsx   Maps raw API data to UI rows + batch actions
│   └── UIContext.tsx        Current page, search filter, add dialog, toasts
└── components/
    ├── layout/              Dashboard, Toolbar
    ├── pages/               HomePage (stats), SettingsPage
    ├── torrents/            TorrentTable, AddTorrentDialog
    └── ui/                  Reusable pieces (Button, Modal, ConfirmDialog)
src-tauri/                   Tauri shell (window config, dialog plugin)
```

---

## How it works

### Data flow
1. **Startup:** `useTorrent` calls `GET /api/torrents` for the list of `{info_hash, download_path}`, then fetches each torrent's status. If the backend can't be reached, it retries every 5 seconds.
2. **Polling:** every **500 ms** it refreshes only the torrents that are currently downloading.
3. **Mapping:** `TorrentContext` turns raw backend data into table rows:
   - `progress = downloaded_pieces / total_pieces × 100`
   - `size` = `total_size` converted to GB
   - `status` is derived from the flags in this order: downloading → seeding → completed (all pieces) → paused
4. **Stalls:** a download that stays at 0 MB/s for 30 seconds is marked as stalled and can be retried.
5. **Components** read everything through `useTorrents()` and `useUI()`.

### Status changes (pause / resume / seed)
- The GUI sends `PUT /api/torrents/status/...` and shows the requested state as *pending* until the backend has applied it.
- While that request is in flight, polling skips the torrent. This matters because resuming re-validates every piece on disk and can take a while.
- Clicks made during a pending request are **queued**, and the latest one is sent when the current request finishes.
- When everything settles, the real state is fetched from the backend.

### Torrent names
The backend doesn't return a name, so the `.torrent` file path is saved in localStorage (`app.torrentFilePaths`) when you add a torrent. The display name is that file name without `.torrent`.

### Adding a torrent
`AddTorrentDialog` uses Tauri's native dialogs to pick a `.torrent` file and a download folder, then calls `POST /api/torrents`. If "start downloading on add" is enabled (the default), it then resumes the torrent automatically.

---

## Backend API

The backend serves interactive Swagger docs at `http://localhost:5000/apidocs/`.

| Method | Endpoint | Purpose | Used by GUI |
|---|---|---|---|
| GET | `/api/torrents` | List torrents | Yes |
| POST | `/api/torrents` | Add a torrent | Yes |
| DELETE | `/api/torrents/{info_hash}/{download_path}` | Remove a torrent | Yes |
| GET | `/api/torrents/status/{info_hash}/{download_path}` | Status of one torrent | Yes |
| PUT | `/api/torrents/status/{info_hash}/{download_path}` | Start / stop downloading and seeding | Yes |
| GET | `/api/torrents/settings/{info_hash}/{download_path}` | Settings of one torrent | No |
| PUT | `/api/torrents/settings/{info_hash}/{download_path}` | Change settings of one torrent | No |
| GET | `/api/global_settings` | Read global settings | Yes |
| PUT | `/api/global_settings` | Change global settings | Yes |

### Path parameters
- `info_hash`: 40 hex characters (20 bytes).
- `download_path`: URL-encoded **twice** (`encodePath`). Flask decodes one layer and the backend decodes the other, so slashes in the path don't break routing.

### Request bodies

All bodies must be non-empty JSON objects.

**Add a torrent** (`POST /api/torrents`)

| Field | Type | Required |
|---|---|---|
| `file_path` | non-empty string | Yes |
| `download_path` | non-empty string | Yes |
| `max_connections` | integer ≥ 0 | No |
| `download_speed_limit` | number ≥ 0 | No |
| `upload_speed_limit` | number ≥ 0 | No |
| `tracker_amount` | integer ≥ 0 | No |

**Torrent settings** (`PUT /api/torrents/settings/...`): the four optional fields above. Unknown fields are rejected.

**Torrent status** (`PUT /api/torrents/status/...`): `is_downloading` and/or `is_seeding` (booleans). `true` starts the mode, `false` stops it, and an omitted field is left unchanged.

**Global settings** (`PUT /api/global_settings`): any of `enable_dht`, `enable_port_forwarding`, `enable_receiving_peers` (booleans). Omitted fields are left unchanged.

### Error codes

| Code | Meaning |
|---|---|
| 400 | Invalid info hash or request body |
| 404 | Torrent not found (`GET` status / settings) |
| 409 | Torrent already exists (`POST`) |
| 500 | The operation failed |

---

## Known issues / TODO

- **The production build likely fails.** `tauri.conf.json` expects the built frontend in `../build`, but Vite outputs to `dist`. Change it to `"frontendDist": "../dist"`.
- **Magnet links don't work.** The tab exists, but Submit only works for `.torrent` files because the backend has no magnet endpoint.
- **Finding a newly added torrent is fragile.** `POST /api/torrents` doesn't return the `info_hash`, so the GUI compares the torrent list before and after adding. Have the POST return it instead.
- **Limited per-torrent settings.** Max connections and tracker amount can be set when adding a torrent, but not changed afterwards. There are no speed limit inputs, because the backend saves speed limits without applying them.
- **Same torrent in two folders.** The backend identifies a torrent by `info_hash` + `download_path`, but the GUI uses only `info_hash`, so the two entries get mixed up.
