import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import torrents_manager


async def main():

    torrent_settings = torrents_manager.TorrentSettings()

    # torrent_file_path = "C:\\Users\\itays\\Downloads\\Fedora-Budgie-Live-x86_64-45.torrent"
    # download_path = "C:\\Users\\itays\\Downloads\\"
    torrent_file_path = "/home/ori/Desktop/torrentsfortest/fedora.torrent"
    download_path = "/home/ori/Desktop/torrentsfortest/fedora"
    info_hash = torrents_manager.TorrentFile(torrent_file_path).info_hash
    try:
        await torrents_manager.start_torrent_client()
        res = await torrents_manager.add_new_torrent(torrent_file_path, download_path, torrent_settings)
        await torrents_manager.change_torrent_status(info_hash, download_path, is_downloading=True, is_seeding=True)

       
        while True:
            await asyncio.sleep(5)

    except Exception as e:
        print(f"An error occurred: {e}")
    finally:
        await torrents_manager.stop_torrent_client()
asyncio.run(main())