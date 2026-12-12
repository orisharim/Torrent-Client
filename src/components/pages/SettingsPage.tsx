import React, { useState } from "react";
import { Settings as SettingsIcon, X } from "lucide-react";
import { useTorrents } from "../../context/TorrentContext";
import { useUI } from "../../context/UIContext";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { useSettings, DEFAULT_GLOBAL_SETTINGS } from "../../hooks/useSettings";
import type { GlobalSettings } from "../../services/types";
import { getShowHoverCard, setShowHoverCard, getStartDownloadingOnAdd, setStartDownloadingOnAdd } from "../../services/preferences";

type ToggleProps = { checked: boolean; onChange: (v: boolean) => void };

const Toggle = ({ checked, onChange }: ToggleProps) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors duration-200 focus:outline-none ${
      checked ? "bg-blue-500" : "bg-stone-300 dark:bg-stone-600"
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform duration-200 ${
        checked ? "translate-x-4" : "translate-x-1"
      }`}
    />
  </button>
);

const Row = ({ label, sub, children }: { label: string; sub?: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-3">
    <div className="min-w-0">
      <div className="text-sm text-stone-700 dark:text-stone-200">{label}</div>
      {sub && <div className="text-xs text-stone-400 dark:text-stone-500 mt-0.5 truncate" title={sub}>{sub}</div>}
    </div>
    <div className="ms-4 shrink-0">{children}</div>
  </div>
);

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-3">
    <h3 className="text-xs font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wide">{title}</h3>
    <div className="flex flex-col gap-4">{children}</div>
  </div>
);

type SettingsPageProps = {
  onClose: () => void;
};

export const SettingsPage = ({ onClose }: SettingsPageProps) => {
  const { showToast } = useUI();
  const { settings: liveSettings, loading, loadError, saveSettings, resetSettings } = useSettings();
  const [settings, setSettings] = useState<GlobalSettings>(DEFAULT_GLOBAL_SETTINGS);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [startOnAdd, setStartOnAdd] = useState(getStartDownloadingOnAdd);
  const [hoverCard, setHoverCard] = useState(getShowHoverCard);

  // adopt the server-loaded settings as the editable draft once, when they first arrive
  const [prevLiveSettings, setPrevLiveSettings] = useState(liveSettings);
  if (prevLiveSettings !== liveSettings) {
    setPrevLiveSettings(liveSettings);
    setSettings(liveSettings);
  }

  const update = <K extends keyof GlobalSettings>(key: K, value: GlobalSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    // local preferences don't depend on the server
    setStartDownloadingOnAdd(startOnAdd);
    setShowHoverCard(hoverCard);
    // never send the placeholder defaults over settings that couldn't be loaded
    if (!loadError) {
      setSaving(true);
      try {
        await saveSettings(settings);
      } catch (err) {
        console.error("Failed to save settings: ", err);
        showToast("Failed to save connection settings", "error");
        return;
      } finally {
        setSaving(false);
      }
    }
    setSaved(true);
    showToast(loadError ? "Preferences saved (connection settings unchanged)" : "Settings saved");
    setTimeout(() => { setSaved(false); onClose(); }, 1200);
  };

  const handleReset = () => {
    if (confirm("Reset all settings to defaults?")) {
      resetSettings()
        .then(setSettings)
        .catch((err) => {
          console.error("Failed to reset settings: ", err);
          showToast("Failed to reset connection settings", "error");
        });
      setStartOnAdd(true);
      setHoverCard(true);
    }
  };

  return (
    <Modal
      onClose={onClose}
      widthCls="max-w-xl h-[85vh] max-h-[600px]"
      panelCls="bg-stone-50 dark:bg-stone-900 flex flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between px-5 py-4 bg-white dark:bg-stone-800 border-b border-blue-100 dark:border-blue-900 shrink-0">
        <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400">
          <SettingsIcon size={18} />
          <span className="font-semibold text-base">Settings</span>
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded-full text-stone-400 dark:text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-700 hover:text-stone-600 dark:hover:text-stone-300 transition-colors"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-5">
        <div className="bg-white dark:bg-stone-800 border border-blue-100 dark:border-blue-900 rounded-xl p-5 flex flex-col gap-6">
          <Section title="Connection">
            {loading || loadError ? (
              <p className={`text-sm ${loadError ? "text-red-600 dark:text-red-400" : "text-stone-500 dark:text-stone-400"}`}>
                {loadError ? "Couldn't load connection settings from the server. Reopen Settings to try again." : "Loading…"}
              </p>
            ) : (
              <>
                <Row label="Enable receiving peers">
                  <Toggle checked={settings.enable_receiving} onChange={(v) => update("enable_receiving", v)} />
                </Row>
                <Row label="Enable DHT" sub="Distributed hash table for trackerless torrents">
                  <Toggle checked={settings.enable_dht} onChange={(v) => update("enable_dht", v)} />
                </Row>
                <Row label="Enable port forwarding">
                  <Toggle checked={settings.enable_port_downloading} onChange={(v) => update("enable_port_downloading", v)} />
                </Row>
                <p className="text-xs text-stone-400 dark:text-stone-500">
                  Connection limits and speed limits are per-torrent — configure them when adding a torrent.
                </p>
              </>
            )}
          </Section>

          <Section title="Adding torrents">
            <Row label="Start downloading when added" sub="Turn off to add torrents paused">
              <Toggle checked={startOnAdd} onChange={setStartOnAdd} />
            </Row>
          </Section>

          <Section title="Interface">
            <Row label="Show info card on hover" sub="Turn off to hide the card that follows the mouse over a torrent">
              <Toggle checked={hoverCard} onChange={setHoverCard} />
            </Row>
          </Section>

          <DangerZone onReset={handleReset} />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 px-5 py-3 bg-white dark:bg-stone-800 border-t border-blue-100 dark:border-blue-900 shrink-0">
        <Button text="Cancel" action={onClose} />
        <button
          type="button"
          onClick={() => { void handleSave(); }}
          disabled={loading || saving || saved}
          className={`text-sm px-4 py-2 rounded-full text-white font-medium transition-colors ${
            saved ? "bg-green-500" : "bg-blue-600 hover:bg-blue-700"
          }`}
        >
          {saved ? "Saved!" : "Save changes"}
        </button>
      </div>
    </Modal>
  );
};

const DangerZone = ({ onReset }: { onReset: () => void }) => {
  const { torrents, clearCompleted } = useTorrents();
  const { showToast } = useUI();
  const hasCompleted = torrents.some((torrent) => torrent.status === "Completed");

  return (
    <Section title="Danger zone">
      <Row label="Clear all completed torrents" sub="Removes completed entries from the list">
        <Button
          text="Clear"
          action={() => { clearCompleted(); showToast("Completed torrents cleared"); }}
          variant="danger"
          disabled={!hasCompleted}
        />
      </Row>
      <Row label="Reset all settings" sub="Restores defaults — cannot be undone">
        <Button text="Reset" action={onReset} variant="danger" />
      </Row>
    </Section>
  );
};
