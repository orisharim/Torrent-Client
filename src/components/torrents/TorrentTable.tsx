import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { Download, MoreVertical, Pause, Play, RotateCw, Trash2, WifiOff, X } from "lucide-react";
import { useTorrents } from "../../context/TorrentContext";
import type { Torrent, TorrentStatus } from "../../services/types";
import { useUI } from "../../context/UIContext";
import { useOnline } from "../../hooks/useOnline";
import { getShowHoverCard } from "../../services/preferences";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import Modal from "../ui/Modal";

const statusStyles: Record<TorrentStatus, string> = {
  Downloading: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  Paused:      "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
  Completed:   "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  Seeding:     "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300",
};

type EmptyStateProps = {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
};

const EmptyState = ({ icon, title, description, action }: EmptyStateProps) => (
  <div className="flex flex-col items-center justify-center gap-2 py-10 px-4 text-center">
    {icon && <div className="text-stone-300 dark:text-stone-600 mb-1">{icon}</div>}
    <p className="text-sm font-medium text-stone-600 dark:text-stone-300">{title}</p>
    {description && <p className="text-xs text-stone-400 dark:text-stone-500">{description}</p>}
    {action && <div className="mt-3">{action}</div>}
  </div>
);

const statusPriority: Record<Torrent["status"], number> = {
  Downloading: 0,
  Seeding: 1,
  Paused: 2,
  Completed: 3,
};

const formatEstimatedTime = (torrent: Torrent) => {
  if (torrent.status !== "Downloading" || torrent.speed <= 0 || torrent.progress >= 100 || torrent.size <= 0) {
    return "—";
  }

  const remainingGb = torrent.size * (1 - torrent.progress / 100);
  const remainingMb = remainingGb * 1024;
  const seconds = Math.max(0, Math.round(remainingMb / torrent.speed));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
};

// why a downloading torrent has no data flowing: no peers yet, every peer is choking us,
// or some have unchoked us but haven't sent anything yet
const waitingNote = (torrent: Torrent): string | null => {
  if (!torrent.isDownloading || torrent.speed > 0 || torrent.progress >= 100) return null;
  if (torrent.peers === 0) return "Searching for peers…";
  const plural = (count: number) => `${count} peer${count === 1 ? "" : "s"}`;
  return torrent.unchokedPeers === 0
    ? `Choked · waiting for ${plural(torrent.peers)} to unchoke`
    : `Waiting for data from ${plural(torrent.unchokedPeers)}`;
};

// info card that follows the mouse while hovering a row; positioned directly on the DOM node
// (via ref) so mouse movement doesn't re-render the whole table
type HoverCardProps = { torrent: Torrent; standby: boolean; cardRef: RefObject<HTMLDivElement | null> };

const HoverCard = ({ torrent, standby, cardRef }: HoverCardProps) => {
  const rows: [string, string][] = [
    ["Status", standby ? "Standby (no internet)" : torrent.status],
    ["Size", torrent.size > 0 ? `${torrent.size.toFixed(2)} GB` : "Unknown"],
    ["Progress", `${torrent.progress.toFixed(2)}%`],
    ["Speed", !standby && torrent.speed > 0 ? `${torrent.speed.toFixed(2)} MB/s` : "—"],
    ["Upload", !standby && torrent.uploadSpeed > 0 ? `${torrent.uploadSpeed.toFixed(2)} MB/s` : "—"],
    ["Peers", String(torrent.peers)],
    ["ETA", standby ? "—" : formatEstimatedTime(torrent)],
  ];

  return createPortal(
    <div
      ref={cardRef}
      className="fixed z-50 pointer-events-none max-w-xs rounded-xl border border-blue-100 dark:border-blue-900 bg-white dark:bg-stone-800 shadow-lg px-3 py-2.5 text-xs"
      style={{ left: 0, top: 0 }}
    >
      <p className="font-semibold text-sm text-gray-800 dark:text-gray-100 wrap-break-word mb-2">{torrent.name}</p>
      <div className="w-full bg-blue-100 dark:bg-blue-900/40 rounded-full h-1.5 overflow-hidden mb-2">
        <div className="bg-blue-500 h-full rounded-full" style={{ width: `${torrent.progress}%` }} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-blue-500 dark:text-blue-400">{label}</dt>
            <dd className="text-gray-700 dark:text-gray-200 text-end">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 font-mono text-[10px] text-stone-400 dark:text-stone-500 break-all">{torrent.id}</p>
    </div>,
    document.body,
  );
};

export const TorrentTable = () => {
  const {
    torrents,
    loading,
    serverOffline,
    refresh,
    selected,
    setSelected, 
    toggleSelect,
    pauseTorrent, 
    resumeTorrent,
    retryTorrent,
    deleteTorrents,
    setTorrentFlags,
  } = useTorrents();
  const { filterText, openAddDialog } = useUI();
  const online = useOnline();

  const [pendingDelete, setPendingDelete] = useState<string[]>([]);
  const [actionsFor, setActionsFor] = useState<Torrent | null>(null);

  // id of the row under the mouse; the card reads the live torrent so its values keep updating
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const mouseRef = useRef({ x: 0, y: 0 });

  const placeCard = () => {
    const el = cardRef.current;
    if (!el) return;
    const gap = 16;
    const { x, y } = mouseRef.current;
    let left = x + gap;
    let top = y + gap;
    if (left + el.offsetWidth > window.innerWidth - 8) left = x - el.offsetWidth - gap;
    if (top + el.offsetHeight > window.innerHeight - 8) top = y - el.offsetHeight - gap;
    el.style.left = `${Math.max(8, left)}px`;
    el.style.top = `${Math.max(8, top)}px`;
  };

  const handleRowMove = (event: MouseEvent) => {
    mouseRef.current = { x: event.clientX, y: event.clientY };
    placeCard();
  };

  useLayoutEffect(() => { if (hoveredId) placeCard(); });

  const filtered = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    const matching = query === "" ? torrents : torrents.filter((torrent) => torrent.name.toLowerCase().includes(query));
    return [...matching].sort((a, b) => statusPriority[a.status] - statusPriority[b.status]);
  }, [torrents, filterText]);

  const allSelected = filtered.length > 0 && filtered.every((torrent) => selected.has(torrent.id));
  const someSelected = selected.size > 0 && !allSelected;

  const toggleSelectAll = () => {
    setSelected(allSelected ? new Set() : new Set(filtered.map((torrent) => torrent.id)));
  };

  const deleteTitle = pendingDelete.length > 1
    ? `Delete ${pendingDelete.length} torrents?`
    : "Delete Torrent?";

  return (
    <div className="bg-white dark:bg-stone-800 border border-blue-100 dark:border-blue-900 rounded-2xl overflow-hidden shadow-sm">
      {loading ? (
        <EmptyState title="Loading…" />
      ) : serverOffline ? (
        <EmptyState
          icon={<WifiOff size={28} />}
          title="Can't reach the torrent server"
          description="Make sure the server is running. Retrying automatically…"
          action={<Button text="Retry now" variant="primary" action={() => { void refresh(); }} />}
        />
      ) : torrents.length === 0 ? (
        <EmptyState
          icon={<Download size={28} />}
          title="No torrents yet"
          description="Click Add Torrent to get started"
          action={<Button text="Add Torrent" variant="primary" action={() => openAddDialog("file")} />}
        />
      ) : filtered.length === 0 ? (
        <EmptyState title={`No torrents match "${filterText.trim()}"`} />
      ) : (
        <div className="overflow-x-hidden">
          {!online && (
            <div className="flex items-center gap-2 px-4 py-2 text-sm bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 border-b border-amber-100 dark:border-amber-900">
              <WifiOff size={16} />
              No internet connection — active torrents are on standby
            </div>
          )}
          <table className="w-full text-sm table-fixed">
            <TableHead
              allSelected={allSelected}
              someSelected={someSelected}
              onToggleAll={toggleSelectAll}
            />
            <tbody>
              {filtered.map((torrent, index) => (
                <TableRow
                  key={torrent.id}
                  index={index}
                  torrent={torrent}
                  standby={!online && (torrent.isDownloading || torrent.isSeeding)}
                  selected={selected.has(torrent.id)}
                  onToggleSelect={toggleSelect}
                  onSetFlags={setTorrentFlags}
                  onRetry={retryTorrent}
                  onOpenActions={setActionsFor}
                  onHoverStart={(event) => {
                    if (!getShowHoverCard()) return;
                    mouseRef.current = { x: event.clientX, y: event.clientY };
                    setHoveredId(torrent.id);
                  }}
                  onHoverMove={handleRowMove}
                  onHoverEnd={() => setHoveredId(null)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {hoveredId && !actionsFor && (() => {
        const hovered = torrents.find((t) => t.id === hoveredId);
        return hovered ? (
          <HoverCard
            torrent={hovered}
            standby={!online && (hovered.isDownloading || hovered.isSeeding)}
            cardRef={cardRef}
          />
        ) : null;
      })()}

      {pendingDelete.length > 0 && (
        <ConfirmDialog
          title={deleteTitle}
          message="This action cannot be undone."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={() => { deleteTorrents(pendingDelete); setPendingDelete([]); }}
          onCancel={() => setPendingDelete([])}
        />
      )}

      {actionsFor && (() => {
        // read the live torrent so the dialog keeps updating while open
        const live = torrents.find((t) => t.id === actionsFor.id) ?? actionsFor;
        return (
          <ActionsModal
            torrent={live}
            standby={!online && (live.isDownloading || live.isSeeding)}
            onClose={() => setActionsFor(null)}
            onPause={() => pauseTorrent(live.id)}
            onResume={() => resumeTorrent(live.id)}
            onRetry={() => retryTorrent(live.id)}
            onDelete={() => { setPendingDelete([live.id]); setActionsFor(null); }}
          />
        );
      })()}
    </div>
  );
};

type TableHeadProps = {
  allSelected: boolean;
  someSelected: boolean;
  onToggleAll: () => void;
};

const TableHead = ({ allSelected, someSelected, onToggleAll }: TableHeadProps) => (
  <thead>
    <tr className="bg-blue-50 dark:bg-blue-950/60 text-xs font-semibold text-blue-500 dark:text-blue-400 uppercase tracking-wide border-b border-blue-100 dark:border-blue-900">
      <th className="px-4 py-3 w-12 align-middle">
        <input
          type="checkbox"
          checked={allSelected}
          ref={(el) => { if (el) el.indeterminate = someSelected; }}
          onChange={onToggleAll}
          className="rounded border-blue-300 dark:border-blue-600 text-blue-600 focus:ring-blue-500 cursor-pointer"
        />
      </th>
      <th className="text-start px-4 py-3 w-[22%]">Name</th>
      <th className="text-start px-4 py-3 w-[9%] whitespace-nowrap">Size</th>
      <th className="text-start px-4 py-3 w-[16%]">Progress</th>
      <th className="text-start px-4 py-3 w-[11%] whitespace-nowrap hidden sm:table-cell">Speed</th>
      <th className="text-start px-4 py-3 w-[9%] whitespace-nowrap hidden sm:table-cell">ETA</th>
      <th className="px-3 py-3 w-[12%] whitespace-nowrap text-center">Downloading</th>
      <th className="px-3 py-3 w-[9%] whitespace-nowrap text-center">Seeding</th>
      <th className="text-center px-2 py-3 w-20">Actions</th>
    </tr>
  </thead>
);

type TableRowProps = {
  index: number;
  torrent: Torrent;
  standby: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onSetFlags: (id: string, isDownloading: boolean, isSeeding: boolean) => void;
  onRetry: (id: string) => void;
  onOpenActions: (torrent: Torrent) => void;
  onHoverStart: (event: MouseEvent) => void;
  onHoverMove: (event: MouseEvent) => void;
  onHoverEnd: () => void;
};

const failedBadgeCls = "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300";

const TableRow = ({ index, torrent, standby, selected, onToggleSelect, onSetFlags, onRetry, onOpenActions, onHoverStart, onHoverMove, onHoverEnd }: TableRowProps) => {
  // while a change is being applied, show the requested value in a lighter color;
  // the real state is only shown once the backend finishes
  const shownDownloading = torrent.pending?.isDownloading ?? torrent.isDownloading;
  const shownSeeding = torrent.pending?.isSeeding ?? torrent.isSeeding;
  const pendingClass = torrent.pending ? "opacity-40" : "";
  const waiting = !standby && !torrent.stalled && !torrent.pending ? waitingNote(torrent) : null;
  return (
  <tr
    onMouseEnter={onHoverStart}
    onMouseMove={onHoverMove}
    onMouseLeave={onHoverEnd}
    onClick={(event) => {
      // clicks on the checkboxes / buttons keep their own behavior
      if ((event.target as HTMLElement).closest("input, button")) return;
      onOpenActions(torrent);
    }}
    className={`cursor-pointer text-sm border-b border-blue-50 dark:border-blue-900/50 last:border-0 transition-colors hover:bg-blue-50/50 dark:hover:bg-blue-900/20 ${selected ? "bg-blue-50 dark:bg-blue-900/30" : index % 2 ? "bg-blue-50/30 dark:bg-blue-950/20" : "bg-white dark:bg-stone-800"}`}>
    <td className="px-4 py-3">
      <input
        type="checkbox"
        checked={selected}
        onChange={() => onToggleSelect(torrent.id)}
        className="rounded border-blue-300 dark:border-blue-600 text-blue-600 focus:ring-blue-500 cursor-pointer"
      />
    </td>

    <td className="px-4 py-3 font-medium text-gray-800 dark:text-gray-100">
      <div className="max-w-64 truncate" >{torrent.name}</div>
      {standby && (
        <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-xs font-medium ${statusStyles.Paused}`}>
          Standby · No internet connection
        </span>
      )}
      {!standby && torrent.stalled && (
        <div className="flex items-center gap-2 mt-1">
          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${failedBadgeCls}`}>Download failed</span>
          <button
            onClick={() => onRetry(torrent.id)}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            Try again
          </button>
        </div>
      )}
    </td>
    <td className="px-4 py-3 text-gray-500 dark:text-gray-400 whitespace-nowrap">{torrent.size > 0 ? `${torrent.size.toFixed(2)} GB` : "—"}</td>

    <td className="px-4 py-3">
      <div className="flex items-center gap-2">
        {waiting ? (
          // takes the progress bar's place while no data is flowing
          <span
            className="flex-1 min-w-0 px-2 py-0.5 rounded-lg text-xs font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
            title={`${torrent.unchokedPeers} of ${torrent.peers} connected peers aren't choking you`}
          >
            {waiting}
          </span>
        ) : (
          <div className="flex-1 min-w-16 bg-blue-100 dark:bg-blue-900/40 rounded-full h-2 overflow-hidden">
            <div
              className="bg-blue-500 h-full rounded-full transition-all duration-500"
              style={{ width: `${torrent.progress}%` }}
            />
          </div>
        )}
        <span className="text-xs text-gray-500 dark:text-gray-400 w-8 text-end">{Math.round(torrent.progress)}%</span>
      </div>
    </td>

    <td className="px-4 py-3 text-gray-600 dark:text-gray-300 whitespace-nowrap hidden sm:table-cell">
      {!standby && torrent.speed > 0 ? `${torrent.speed.toFixed(2)} MB/s` : "—"}
      {!standby && torrent.uploadSpeed > 0 && (
        <div className="text-xs text-indigo-600 dark:text-indigo-300">↑ {torrent.uploadSpeed.toFixed(2)} MB/s</div>
      )}
    </td>

    <td className="px-4 py-3 text-gray-600 dark:text-gray-300 whitespace-nowrap hidden sm:table-cell">
      {formatEstimatedTime(torrent)}
    </td>

    <td className="px-3 py-3 text-center">
      <input
        type="checkbox"
        checked={shownDownloading}
        onChange={(event) => onSetFlags(torrent.id, event.target.checked, shownSeeding)}
        title="Downloading"
        className={`rounded border-blue-300 dark:border-blue-600 text-blue-600 focus:ring-blue-500 cursor-pointer ${pendingClass}`}
      />
    </td>

    <td className="px-3 py-3 text-center">
      <input
        type="checkbox"
        checked={shownSeeding}
        onChange={(event) => onSetFlags(torrent.id, shownDownloading, event.target.checked)}
        title="Seeding"
        className={`rounded border-blue-300 dark:border-blue-600 text-blue-600 focus:ring-blue-500 cursor-pointer ${pendingClass}`}
      />
    </td>

    <td className="px-2 py-3 text-center">
      <button
        onClick={() => onOpenActions(torrent)}
        title="Actions"
        className="p-1.5 rounded-full text-stone-500 dark:text-stone-400 hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors"
      >
        <MoreVertical size={16} />
      </button>
    </td>
  </tr>
  );
};

type PeersModalProps = { torrent: Torrent; onClose: () => void };

const PeersModal = ({ torrent, onClose }: PeersModalProps) => (
  <Modal onClose={onClose} widthCls="max-w-md" panelCls="bg-white dark:bg-stone-800">
    <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-blue-100 dark:border-blue-900">
      <span className="font-medium text-sm text-stone-800 dark:text-stone-100 truncate" title={torrent.name}>
        Peers · {torrent.name}
      </span>
      <button
        onClick={onClose}
        className="shrink-0 p-1 rounded-full text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-700 transition-colors"
      >
        <X size={16} />
      </button>
    </div>
    <div className="px-4 py-4 text-sm">
      <p className="text-gray-700 dark:text-gray-200">
        Connected peers: <span className="font-semibold">{torrent.peers}</span>
      </p>
      <p className="text-gray-700 dark:text-gray-200">
        Not choking you: <span className="font-semibold">{torrent.unchokedPeers}</span>
      </p>
      {waitingNote(torrent) && (
        <p className="mt-2 text-amber-600 dark:text-amber-400">{waitingNote(torrent)}</p>
      )}
      {/* TODO: list each peer (address, download/upload speed, choke state) once the backend exposes it */}
      <p className="mt-3 text-xs text-stone-500 dark:text-stone-400">
        Per-peer details aren't available yet — the server only reports peer counts.
      </p>
    </div>
  </Modal>
);

type ActionsModalProps = {
  torrent: Torrent;
  standby: boolean;
  onClose: () => void;
  onPause: () => void;
  onResume: () => void;
  onRetry: () => void;
  onDelete: () => void;
};

const ActionsModal = ({ torrent, standby, onClose, onPause, onResume, onRetry, onDelete }: ActionsModalProps) => {
  const [showPeers, setShowPeers] = useState(false);
  const canPause = torrent.status === "Downloading" || torrent.status === "Seeding";
  const canResume = torrent.status === "Paused";
  const failed = !standby && torrent.stalled;
  const badge = standby ? "Standby" : failed ? "Download failed" : torrent.status;
  const badgeCls = standby ? statusStyles.Paused : failed ? failedBadgeCls : statusStyles[torrent.status];

  const details: [string, string][] = [
    ["Size", torrent.size > 0 ? `${torrent.size.toFixed(2)} GB` : "Unknown"],
    ["Progress", `${torrent.progress.toFixed(2)}%`],
    ["Pieces", `${torrent.downloadedPieces} / ${torrent.totalPieces}`],
    ["Speed", !standby && torrent.speed > 0 ? `${torrent.speed.toFixed(2)} MB/s` : "—"],
    ["Upload", !standby && torrent.uploadSpeed > 0 ? `${torrent.uploadSpeed.toFixed(2)} MB/s` : "—"],
    ["ETA", standby ? "—" : formatEstimatedTime(torrent)],
    ["Peers", String(torrent.peers)],
    ["Downloading", torrent.isDownloading ? "Yes" : "No"],
    ["Seeding", torrent.isSeeding ? "Yes" : "No"],
    ["Save to", torrent.downloadPath],
    ["Torrent file", torrent.torrentFilePath],
    ["Info hash", torrent.id],
  ];

  // shown instead of the info dialog so Escape / backdrop only close one dialog at a time
  if (showPeers) return <PeersModal torrent={torrent} onClose={() => setShowPeers(false)} />;

  return (
    <Modal onClose={onClose} widthCls="max-w-md" panelCls="bg-white dark:bg-stone-800">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-blue-100 dark:border-blue-900">
        <span className="font-medium text-sm text-stone-800 dark:text-stone-100 truncate" title={torrent.name}>
          {torrent.name}
        </span>
        <button
          onClick={onClose}
          className="shrink-0 p-1 rounded-full text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-700 transition-colors"
        >
          <X size={16} />
        </button>
      </div>
      <div className="px-4 pt-3">
        <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${badgeCls}`}>{badge}</span>
        <div className="mt-3 w-full bg-blue-100 dark:bg-blue-900/40 rounded-full h-2 overflow-hidden">
          <div className="bg-blue-500 h-full rounded-full" style={{ width: `${torrent.progress}%` }} />
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
          {details.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-blue-500 dark:text-blue-400">{label}</dt>
              <dd className="text-gray-700 dark:text-gray-200 text-end break-all">
                {label === "Peers" ? (
                  <button
                    onClick={() => setShowPeers(true)}
                    title="Show peers"
                    className="underline decoration-dotted text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300"
                  >
                    {value}
                  </button>
                ) : value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="p-2 mt-2 flex flex-col gap-1 border-t border-blue-100 dark:border-blue-900">
        {failed && (
          <button
            onClick={onRetry}
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
          >
            <RotateCw size={16} /> Try again
          </button>
        )}
        {canPause && (
          <button
            onClick={onPause}
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/30 transition-colors"
          >
            <Pause size={16} /> Pause
          </button>
        )}
        {canResume && (
          <button
            onClick={onResume}
            className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
          >
            <Play size={16} /> Resume
          </button>
        )}
        <button
          onClick={onDelete}
          className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors"
        >
          <Trash2 size={16} /> Delete
        </button>
      </div>
    </Modal>
  );
};
