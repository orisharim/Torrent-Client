import { useEffect, useState } from "react";

// tracks the browser's network connectivity (internet/LAN link, not the torrent server)
export function useOnline(): boolean {
    const [online, setOnline] = useState<boolean>(navigator.onLine);

    useEffect(() => {
        const goOnline = () => setOnline(true);
        const goOffline = () => setOnline(false);
        window.addEventListener("online", goOnline);
        window.addEventListener("offline", goOffline);
        return () => {
            window.removeEventListener("online", goOnline);
            window.removeEventListener("offline", goOffline);
        };
    }, []);

    return online;
}
