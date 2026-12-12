export type TorrentStatus = "Downloading" | "Paused" | "Completed" | "Seeding";


// golbal setting only (flask has 3 fields)
export type GlobalSettings = {
  enable_receiving : boolean;
  enable_dht : boolean;
  enable_port_downloading : boolean;
};

// raw torrent as tracked by useTorrent (backend fields + the remembered .torrent path)
export type BackendTorrent = {
  torrentFilePath: string;
  info_hash: string;
  download_path: string;
  timestamp: number;
  download_speed: number;
  upload_speed: number;
  downloaded_pieces: number;
  total_pieces: number;
  total_size: number;
  is_downloading: boolean;
  is_seeding: boolean;
  connected_peers: number;
  unchoked_peers: number;
};

// per-torrent limits chosen when adding; an omitted field keeps the backend's default
export type TorrentLimits = {
  max_connections?: number; // 0 = unlimited
  tracker_amount?: number; // trackers contacted at once, 0 = all
};

// torrent as displayed in the UI
export type Torrent = {
  id: string; // info_hash
  name: string;
  size: number; // GB
  progress: number; // 0-100
  speed: number; // MB/s
  uploadSpeed: number; // MB/s
  status: TorrentStatus;
  isDownloading: boolean;
  isSeeding: boolean;
  // requested flags while a status change is still being applied by the backend
  pending?: { isDownloading: boolean; isSeeding: boolean };
  peers: number;
  unchokedPeers: number; // connected peers that aren't choking us
  // downloading but stuck at 0 speed for a while (and not just offline / mid status change)
  stalled: boolean;
  downloadPath: string;
  torrentFilePath: string;
  downloadedPieces: number;
  totalPieces: number;
};
