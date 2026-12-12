import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useTorrent } from "../hooks/useTorrent";
import { useOnline } from "../hooks/useOnline";
import type { Torrent, TorrentLimits, TorrentStatus } from "../services/types";

type TorrentContextType = {
  torrents: Torrent[];
  loading: boolean;
  serverOffline: boolean;
  selected: Set<string>;
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>;
  toggleSelect: (id: string) => void;
  addTorrent: (torrentFilePath: string, downloadPath: string, limits?: TorrentLimits) => Promise<void>;
  pauseTorrent: (id: string) => void;
  resumeTorrent: (id: string) => void;
  retryTorrent: (id: string) => void;
  pauseAll: () => void;
  pauseSelected: () => void;
  deleteTorrents: (ids: string[]) => void;
  updateTorrentStatus: (id: string, status: TorrentStatus) => void;
  setTorrentFlags: (id: string, isDownloading: boolean, isSeeding: boolean) => void;
  clearCompleted: () => void;
  refresh: () => Promise<void>;
};

// how long a download may sit at 0 MB/s before it's reported as failed
const STALL_TIMEOUT_MS = 30_000;

const TorrentContext = createContext<TorrentContextType>({
  torrents: [],
  loading: true,
  serverOffline: false,
  selected: new Set(),
  setSelected: () => {},
  toggleSelect: () => {},
  addTorrent: async () => {},
  pauseTorrent: () => {},
  resumeTorrent: () => {},
  retryTorrent: () => {},
  pauseAll: () => {},
  pauseSelected: () => {},
  deleteTorrents: () => {},
  updateTorrentStatus: () => {},
  setTorrentFlags: () => {},
  clearCompleted: () => {},
  refresh: async () => {},
});

// eslint-disable-next-line react-refresh/only-export-components
export const useTorrents = () => useContext(TorrentContext);

const deriveStatus = (t: { is_downloading: boolean; is_seeding: boolean; downloaded_pieces: number; total_pieces: number }): TorrentStatus => {
  if (t.is_downloading) return "Downloading";
  if (t.is_seeding) return "Seeding";
  if (t.total_pieces > 0 && t.downloaded_pieces >= t.total_pieces) return "Completed";
  return "Paused";
};

const torrentName = (torrentFilePath: string) => {
  const base = torrentFilePath.split(/[\\/]/).pop() ?? torrentFilePath;
  return base.replace(/\.torrent$/i, "");
};

export const TorrentProvider = ({ children }: { children: React.ReactNode }) => {
  const {
    torrents: rawTorrents, pendingFlags, serverOffline, loading,
    addTorrent: hookAddTorrent, pauseTorrent: hookPauseTorrent, resumeTorrent: hookResumeTorrent,
    deleteTorrent: hookDeleteTorrent, setStatus, refresh,
  } = useTorrent();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const online = useOnline();
  // when each torrent's speed first dropped to 0 while downloading (cleared as soon as data flows again)
  const [zeroSpeedSince, setZeroSpeedSince] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());

  // track which torrents are idle (kept in state, updated outside of render)
  useEffect(() => {
    const t0 = Date.now();
    // syncing derived timing state with polled data; bails out (returns prev) when nothing changed
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setZeroSpeedSince((prev) => {
      const next: Record<string, number> = {};
      for (const t of rawTorrents) {
        const idle = online && t.is_downloading && t.download_speed <= 0
          && t.downloaded_pieces < t.total_pieces && !pendingFlags[t.info_hash];
        if (idle) next[t.info_hash] = prev[t.info_hash] ?? t0;
      }
      const same = Object.keys(next).length === Object.keys(prev).length
        && Object.keys(next).every((k) => prev[k] === next[k]);
      return same ? prev : next;
    });
  }, [rawTorrents, pendingFlags, online]);

  // tick the clock while something is idle so the stall timeout can fire
  const anyIdle = Object.keys(zeroSpeedSince).length > 0;
  useEffect(() => {
    if (!anyIdle) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [anyIdle]);

  const torrents = useMemo<Torrent[]>(() => rawTorrents.map((t) => {
    const since = zeroSpeedSince[t.info_hash];
    return { ...t, stalled: since !== undefined && now - since >= STALL_TIMEOUT_MS };
  }).map(({ stalled, ...t }) => ({
    stalled,
    id: t.info_hash,
    name: torrentName(t.torrentFilePath),
    size: (t.total_size ?? 0) / 1024 ** 3,
    progress: t.total_pieces > 0 ? (t.downloaded_pieces / t.total_pieces) * 100 : 0,
    // backend already reports MB/s (see _calculate_download_speed in torrent_session.py)
    speed: Math.round(t.download_speed * 100) / 100,
    uploadSpeed: Math.round(t.upload_speed * 100) / 100,
    status: deriveStatus(t),
    isDownloading: t.is_downloading,
    isSeeding: t.is_seeding,
    pending: pendingFlags[t.info_hash]
      ? { isDownloading: pendingFlags[t.info_hash].is_downloading, isSeeding: pendingFlags[t.info_hash].is_seeding }
      : undefined,
    peers: t.connected_peers,
    unchokedPeers: t.unchoked_peers,
    downloadPath: t.download_path,
    torrentFilePath: t.torrentFilePath,
    downloadedPieces: t.downloaded_pieces,
    totalPieces: t.total_pieces,
  })), [rawTorrents, pendingFlags, zeroSpeedSince, now]);

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); } else { next.add(id); }
      return next;
    });
  }, []);

  const addTorrent = useCallback(async (torrentFilePath: string, downloadPath: string, limits?: TorrentLimits) => {
    await hookAddTorrent(torrentFilePath, downloadPath, limits);
  }, [hookAddTorrent]);

  const findByInfoHash = useCallback(
    (id: string) => rawTorrents.find((t) => t.info_hash === id),
    [rawTorrents],
  );

  const pauseTorrent = useCallback((id: string) => {
    const raw = findByInfoHash(id);
    if (raw) hookPauseTorrent(id, raw.download_path);
  }, [findByInfoHash, hookPauseTorrent]);

  const resumeTorrent = useCallback((id: string) => {
    const raw = findByInfoHash(id);
    if (raw) hookResumeTorrent(id, raw.download_path);
  }, [findByInfoHash, hookResumeTorrent]);

  // "try again": restart the download by pausing and resuming (the hook queues the second request)
  const retryTorrent = useCallback((id: string) => {
    const raw = findByInfoHash(id);
    if (!raw) return;
    setZeroSpeedSince((prev) => {
      if (!(id in prev)) return prev;
      const rest = { ...prev };
      delete rest[id];
      return rest;
    });
    void hookPauseTorrent(id, raw.download_path);
    void hookResumeTorrent(id, raw.download_path);
  }, [findByInfoHash, hookPauseTorrent, hookResumeTorrent]);

  const pauseAll = useCallback(() => {
    rawTorrents.filter((t) => t.is_downloading).forEach((t) => hookPauseTorrent(t.info_hash, t.download_path));
  }, [rawTorrents, hookPauseTorrent]);

  const pauseSelected = useCallback(() => {
    rawTorrents
      .filter((t) => selected.has(t.info_hash) && t.is_downloading)
      .forEach((t) => hookPauseTorrent(t.info_hash, t.download_path));
  }, [rawTorrents, selected, hookPauseTorrent]);

  const deleteTorrents = useCallback((ids: string[]) => {
    ids.forEach((id) => {
      const raw = findByInfoHash(id);
      if (raw) hookDeleteTorrent(id, raw.download_path);
    });
    setSelected((prev) => { const next = new Set(prev); ids.forEach((id) => next.delete(id)); return next; });
  }, [findByInfoHash, hookDeleteTorrent]);

  const updateTorrentStatus = useCallback((id: string, status: TorrentStatus) => {
    if (status === "Downloading") resumeTorrent(id);
    else if (status === "Paused") pauseTorrent(id);
    else if (status === "Seeding") {
      const raw = findByInfoHash(id);
      if (raw) setStatus(id, raw.download_path, false, true);
    }
  }, [resumeTorrent, pauseTorrent, findByInfoHash, setStatus]);

  const setTorrentFlags = useCallback((id: string, isDownloading: boolean, isSeeding: boolean) => {
    const raw = findByInfoHash(id);
    if (raw) setStatus(id, raw.download_path, isDownloading, isSeeding);
  }, [findByInfoHash, setStatus]);

  const clearCompleted = useCallback(() => {
    rawTorrents
      .filter((t) => !t.is_downloading && !t.is_seeding && t.total_pieces > 0 && t.downloaded_pieces >= t.total_pieces)
      .forEach((t) => hookDeleteTorrent(t.info_hash, t.download_path));
  }, [rawTorrents, hookDeleteTorrent]);

  return (
    <TorrentContext.Provider
      value={{
        torrents, loading, serverOffline,
        selected, setSelected, toggleSelect,
        addTorrent, pauseTorrent, resumeTorrent, retryTorrent, pauseAll, pauseSelected,
        deleteTorrents, updateTorrentStatus, setTorrentFlags, clearCompleted, refresh,
      }}
    >
      {children}
    </TorrentContext.Provider>
  );
};
