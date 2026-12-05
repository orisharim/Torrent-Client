import { API_BASE, encodePath } from "../services/backend";
import { useEffect, useRef, useState } from "react";
import { getStartDownloadingOnAdd } from "../services/preferences";
import type { BackendTorrent } from "../services/types";

const POLL_INTERVAL_MS = 500; 



// backend doesn't report a torrent name/file path, so remember the .torrent path at add time
const NAMES_KEY = "app.torrentFilePaths";
const loadNames = (): Record<string, string> => {
    try { return JSON.parse(localStorage.getItem(NAMES_KEY) ?? "{}"); } catch { return {}; }
}
const saveName = (info_hash: string, torrentFilePath: string) => {
    try { localStorage.setItem(NAMES_KEY, JSON.stringify({ ...loadNames(), [info_hash]: torrentFilePath })); } catch { /* ignore */ }
}

// last known torrent list, so the UI survives the backend being off (and can re-add everything after a restart,
// since the backend keeps its torrents in memory only)
const CACHE_KEY = "app.torrentCache";
const loadCache = (): BackendTorrent[] => {
    try {
        const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
}
const saveCache = (list: BackendTorrent[]) => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}
// cached entries are shown as idle: live numbers are meaningless while the backend is unreachable
const idleCopy = (t: BackendTorrent): BackendTorrent => ({ ...t, download_speed: 0, connected_peers: 0 });
const looksLikeTorrentPath = (p: string) => /[\\/]/.test(p) && /\.torrent$/i.test(p);

const jsonHeaders = {"Content-Type" : "application/json"};


const parseJson = async <T>(response : Response) : Promise<T> => {
    if(!response.ok){
        const error = await response.json().catch(() => ({}));
        throw new Error(`Request failed: ${response.status} - ${error.message || ''}`);
    }
    return response.json();
}



const getTorrentStatus = async(info_hash : string, download_path : string) : Promise<BackendTorrent> => {
    const response = await fetch(`${API_BASE}/torrents/status/${info_hash}/${encodePath(download_path)}`, {
        method : "GET",
        headers : jsonHeaders
    });

    const data = await parseJson<{
        message_status: string,
        timestamp: number,
        is_downloading: boolean,
        is_seeding: boolean,
        download_speed: number,
        downloaded_pieces: number,
        total_pieces: number,
        total_size: number,
        connected_peers: number
    }>(response);

   return {torrentFilePath: loadNames()[info_hash] ?? info_hash.slice(0, 8) , info_hash , download_path, ...data}
}


const sameStatus = (a : BackendTorrent, b : BackendTorrent) : boolean =>
    a.is_downloading === b.is_downloading
    && a.is_seeding === b.is_seeding
    && a.download_speed === b.download_speed
    && a.downloaded_pieces === b.downloaded_pieces
    && a.total_pieces === b.total_pieces
    && a.total_size === b.total_size
    && a.connected_peers === b.connected_peers;


const getAllTorrents = async() : Promise<BackendTorrent[]> => {
    const response = await fetch(`${API_BASE}/torrents`, {
        method : "GET",
        headers : jsonHeaders
    });

    const data = await parseJson<{
        message_status : string,
        timestamp : number,
        torrents : Array<{info_hash: string , download_path: string}>
    }>(response)

    const torrents = await Promise.all(
        data.torrents.map(t => getTorrentStatus(t.info_hash , t.download_path))
    );
    return torrents;
}


const postAddTorrent = async(
    torrentFilePath : string, 
    downloadPath : string,
    settings?: any) : Promise<{info_hash : string}> => {
        // snapshot first: the POST doesn't return the info_hash, so the new torrent is the one not listed before
        const keyOf = (t : {info_hash : string, download_path : string}) => `${t.info_hash}|${t.download_path}`;
        const before = new Set((await getAllTorrents()).map(keyOf));
        const response = await fetch(`${API_BASE}/torrents` , {
            method : "POST",
            headers : jsonHeaders,
            body : JSON.stringify({
                file_path: torrentFilePath,
                download_path : downloadPath,
                max_connections : settings?.max_connections,
                download_speed_limit: settings?.download_speed_limit,
                upload_speed_limit : settings?.upload_speed_limit,
                tracker_amount : settings?.tracker_amount 
            })
        });
        await parseJson<{status : string}>(response);
        
        const allTorrents = await getAllTorrents();
        const added = allTorrents.find(t => !before.has(keyOf(t)))

        if(!added){
            throw new Error("Failed to find added torrent")
        }
        return{info_hash : added.info_hash};
}


const postDeleteTorrent = async(info_hash : string, download_path: string): Promise<boolean> => {
    const response = await fetch(`${API_BASE}/torrents/${info_hash}/${encodePath((download_path))}` , 
    {
        method : "DELETE",
        headers : jsonHeaders
    });
    return response.ok;
}


const changeTorrentStatus = async(
        info_hash : string,
        download_path : string,
        is_downloading: boolean,
        is_seeding : boolean,
        ) : Promise<boolean> => { 
    const response = await fetch(
        `${API_BASE}/torrents/status/${info_hash}/${encodePath(download_path)}`, {
            method : "PUT", 
            headers : jsonHeaders,
            body : JSON.stringify({
                is_downloading,
                is_seeding
            })
        }
    );
    return response.ok;
}


// the backend forgot torrents the cache still knows (it was restarted): add them back and restore their flags
const restoreMissing = async(list : BackendTorrent[]) : Promise<BackendTorrent[]> => {
    const missing = loadCache().filter(c => !list.some(l => l.info_hash === c.info_hash && l.download_path === c.download_path));
    let restored = false;
    for (const c of missing) {
        if (!looksLikeTorrentPath(c.torrentFilePath)) continue;
        try {
            const response = await fetch(`${API_BASE}/torrents`, {
                method : "POST",
                headers : jsonHeaders,
                body : JSON.stringify({ file_path : c.torrentFilePath, download_path : c.download_path })
            });
            if (!response.ok) continue;
            restored = true;
            if (c.is_downloading || c.is_seeding) {
                await changeTorrentStatus(c.info_hash, c.download_path, c.is_downloading, c.is_seeding);
            }
        } catch (err) {
            console.error("Failed to restore cached torrent: ", err);
        }
    }
    return restored ? getAllTorrents() : list;
}

//hook useTorrent

export function useTorrent(){
    // start from the cached list so the UI isn't empty while (or if) the backend is unreachable
    const[torrents , setTorrents] = useState<BackendTorrent[]>(() => loadCache().map(idleCopy));
    const[loading , setLoading] = useState(true);
    // the cache is only rewritten once the backend answered at least once, so an empty answer
    // from a restarted backend can't wipe it before the torrents are restored
    const cacheReadyRef = useRef(false);
    const torrentRef = useRef<BackendTorrent[]>([]);

    useEffect(() => {
        torrentRef.current = torrents;
    }, [torrents]);


    useEffect(() => {
        if (cacheReadyRef.current) saveCache(torrents);
    }, [torrents]);

    // true when the backend can't be reached
    const[serverOffline , setServerOffline] = useState(false);

    //intial load
    useEffect(() => {
        getAllTorrents().then(restoreMissing).then((list) => {
            cacheReadyRef.current = true;
            setTorrents(list);
            setServerOffline(false);
            setLoading(false);
        }).catch(err => {
            console.error("Faild to load torrent: " , err);
            setServerOffline(true);
            setLoading(false);
        });
    } , []);

    // reload the whole list from the backend; torrents with a change in flight keep their current state
    const refresh = async() : Promise<void> => {
        try {
            const list = await restoreMissing(await getAllTorrents());
            cacheReadyRef.current = true;
            setServerOffline(false);
            setTorrents((prev) => list.map((t) =>
                pendingRef.current.has(t.info_hash) ? (prev.find((p) => p.info_hash === t.info_hash) ?? t) : t));
        } catch (err) {
            console.error("Failed to refresh torrents: ", err);
            setServerOffline(true);
        }
    }

    // while the server is down, keep trying to reconnect
    useEffect(() => {
        if (!serverOffline) return;
        const retry = setInterval(() => { void refresh(); }, 5000);
        return () => clearInterval(retry);
    }, [serverOffline]);

    // torrents with a status change in flight: the backend can take a long time to apply it
    // (resume re-validates every piece on disk), so polling must not overwrite the optimistic state
    const pendingRef = useRef<Set<string>>(new Set());
    // requested (not yet applied) flags per torrent, so the UI can show them in a "temporary" look
    const [pendingFlags, setPendingFlags] = useState<Record<string, { is_downloading: boolean, is_seeding: boolean }>>({});
    // latest request made while one was in flight; sent once the current one finishes
    const queuedRef = useRef<Map<string, { download_path: string, is_downloading: boolean, is_seeding: boolean }>>(new Map());

    //pull for update on downloading torrent 
    // one batched poll at a time: a slow backend can't pile up overlapping requests, and the whole
    // list is committed in a single state update (one render per tick instead of one per torrent)
    useEffect(() => {
        let inFlight = false;
        const interval = setInterval(async () => {
            if (inFlight) return;
            const targets = torrentRef.current
                .filter((t) => t.is_downloading && !pendingRef.current.has(t.info_hash));
            if (targets.length === 0) return;
            inFlight = true;
            try {
                const results = await Promise.all(
                    targets.map((t) => getTorrentStatus(t.info_hash, t.download_path)));
                const byHash = new Map(results.map((r) => [r.info_hash, r]));
                setTorrents((prev) => {
                    let changed = false;
                    const next = prev.map((p) => {
                        const updated = byHash.get(p.info_hash);
                        if (!updated || pendingRef.current.has(p.info_hash)) return p;
                        // keep the old object when nothing visible changed, so React can skip re-rendering
                        if (sameStatus(p, updated)) return p;
                        changed = true;
                        return updated;
                    });
                    return changed ? next : prev;
                });
            } catch {
                setServerOffline(true);
            } finally {
                inFlight = false;
            }
        }, POLL_INTERVAL_MS);
        return () => clearInterval(interval);
    }, []);


    const addTorrent = async(torrentFilePath : string , downloadPath : string) : Promise<void> => {
        const result = await postAddTorrent(torrentFilePath, downloadPath);
        saveName(result.info_hash, torrentFilePath);
        const status = await getTorrentStatus(result.info_hash, downloadPath);
        setTorrents((prev) => [status , ...prev.filter((t) => t.info_hash !== result.info_hash)]);
        if (getStartDownloadingOnAdd()) {
            void applyStatus(result.info_hash, downloadPath, true, false);
        }
    }

    // the UI keeps showing the real state while a change is in flight (see pendingFlags);
    // it is only updated with the backend's real state once the request settles
    const applyStatus = async(info_hash : string, download_path : string, is_downloading : boolean, is_seeding : boolean) : Promise<void> => {
        setPendingFlags((prev) => ({...prev, [info_hash]: { is_downloading, is_seeding }}));
        if (pendingRef.current.has(info_hash)) {
            queuedRef.current.set(info_hash, { download_path, is_downloading, is_seeding });
            return;
        }
        pendingRef.current.add(info_hash);
        try {
            await changeTorrentStatus(info_hash, download_path, is_downloading, is_seeding);
        } catch (err) {
            console.error("Failed to change torrent status: ", err);
        } finally {
            pendingRef.current.delete(info_hash);
        }
        const next = queuedRef.current.get(info_hash);
        if (next) {
            queuedRef.current.delete(info_hash);
            return applyStatus(info_hash, next.download_path, next.is_downloading, next.is_seeding);
        }
        try {
            const fresh = await getTorrentStatus(info_hash, download_path);
            setTorrents((prev) => prev.map((t) => t.info_hash === info_hash ? fresh : t));
        } catch (err) {
            console.error("Failed to refresh torrent status: ", err);
        } finally {
            clearPending(info_hash);
        }
    }

    const clearPending = (info_hash : string) => setPendingFlags((prev) => {
        const rest = {...prev};
        delete rest[info_hash];
        return rest;
    });

    const currentSeeding = (info_hash : string) => pendingFlags[info_hash]?.is_seeding
        ?? torrentRef.current.find(t => t.info_hash === info_hash)?.is_seeding ?? false;

    const pauseTorrent = (info_hash : string, download_path : string) : Promise<void> =>
        applyStatus(info_hash, download_path, false, currentSeeding(info_hash));

    const resumeTorrent = (info_hash : string, download_path : string) : Promise<void> =>
        applyStatus(info_hash, download_path, true, currentSeeding(info_hash));

    const deleteTorrent = async(info_hash : string , download_path: string) : Promise<void> =>{
        const ok = await postDeleteTorrent(info_hash,download_path); 

        if(ok) {
            setTorrents((prev) => prev.filter((t) => t.info_hash !== info_hash));
        }
    }

    const setStatus = (info_hash : string ,download_path : string , is_downloading: boolean, is_seeding: boolean) : Promise<void> =>
        applyStatus(info_hash, download_path, is_downloading, is_seeding);

    return {
        torrents,
        pendingFlags,
        serverOffline,
        loading,
        addTorrent,
        pauseTorrent, 
        resumeTorrent, 
        deleteTorrent, 
        setStatus,
        refresh,
        changeTorrentStatus, 
        getAllTorrents, 
        getTorrentStatus}

    

}


//TODO: is seeding define in code