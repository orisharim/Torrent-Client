import { Plus, Link, Upload, Activity, Share2, Users } from "lucide-react";
import Button from "../ui/Button";
import { useUI } from "../../context/UIContext";
import { useTorrents } from "../../context/TorrentContext";

export const HomePage = () => {
  const { openAddDialog } = useUI();
  const { torrents, loading } = useTorrents();

  const activeTorrents = torrents.filter((t) => t.status === "Downloading").length;
  const seedingTorrents = torrents.filter((t) => t.status === "Seeding").length;
  const totalPeers = torrents.reduce((sum, t) => sum + t.peers, 0);

  // TODO: backend doesn't report an upload speed anywhere in the torrent status payload yet — always 0 until it does
  const uploadSpeed = 0;

  const stats = [
    { label: "Upload", value: `${uploadSpeed.toFixed(2)} MB/s`, icon: <Upload className="w-5 h-5" /> },
    { label: "Active", value: activeTorrents, icon: <Activity className="w-5 h-5" /> },
    { label: "Seeding", value: seedingTorrents, icon: <Share2 className="w-5 h-5" /> },
    {
      label: "Peers",
      value: totalPeers,
      icon: <Users className="w-5 h-5" />,
      detailsTitle: "Peers per torrent",
      details: torrents.map((t) => ({ label: t.name, value: t.peers })),
    },
  ];

  return (
    <div className="w-full bg-stone-50 dark:bg-stone-900 p-6 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-800 dark:text-stone-100">Home</h1>
          <p className="text-sm text-stone-500 dark:text-stone-400 mt-1">Overview of your torrent activity</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button text="Add Torrent" icon={<Plus size={16} />} action={() => openAddDialog("magnet")} variant="primary" />
          <Button text="Magnet" icon={<Link size={16} />} action={() => openAddDialog("magnet")} />
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {loading
          ? Array.from({ length: 4 }, (_, index) => (
              <div
                key={index}
                className="h-24 rounded-xl border border-blue-100 dark:border-blue-900 bg-white dark:bg-stone-800 animate-pulse"
              />
            ))
          : stats.map((stat) => (
              <div key={stat.label} className="relative group bg-white dark:bg-stone-800 border border-blue-200 dark:border-blue-800 rounded-lg p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-stone-500 dark:text-stone-400">{stat.label}</p>
                  <div className="h-9 w-9 rounded-lg bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    {stat.icon}
                  </div>
                </div>
                <p className="text-xl font-bold mt-2 text-stone-800 dark:text-stone-100">{stat.value}</p>
                {stat.details && (
                  <div
                    role="tooltip"
                    className="invisible opacity-0 group-hover:visible group-hover:opacity-100 transition-opacity absolute start-0 top-full mt-2 z-50 w-72 max-w-[90vw] rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-stone-800 shadow-lg p-3"
                  >
                    {stat.detailsTitle && <p className="text-xs font-semibold uppercase tracking-wide text-blue-500 dark:text-blue-400 mb-2">{stat.detailsTitle}</p>}
                    {stat.details.length === 0 ? (
                      <p className="text-sm text-stone-500 dark:text-stone-400">No torrents</p>
                    ) : (
                      <ul className="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
                        {stat.details.map((d, i) => (
                          <li key={i} className="flex items-center justify-between gap-3 text-sm">
                            <span className="truncate text-stone-700 dark:text-stone-200" title={d.label}>{d.label}</span>
                            <span className="shrink-0 font-medium text-stone-800 dark:text-stone-100">{d.value}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ))}
      </div>
    </div>
  );
};
