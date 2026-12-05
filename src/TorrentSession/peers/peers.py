from dataclasses import dataclass
import asyncio
from random import choice
from typing import List, Tuple
from typing_extensions import Optional

from TorrentSession.peers.peer_connection import PeerConnection
from TorrentSession.session_logger import SessionLogger
from TorrentSession.torrent_file import TorrentFile
from TorrentSession.torrent_storage import TorrentStorage
from torrent_settings import TorrentSettings


@dataclass
class PeerInfo:
    ip: str
    port: int
    failed_connection_attempts: int = 0


class Peers:
    RECONNECT_INTERVAL = 15.0
    REGULAR_UNCHOKE_SLOTS = 4
    OPTIMISTIC_UNCHOKE_SLOTS = 1

    def __init__(self, peer_id: bytes, torrent_metadata: TorrentFile, torrent_storage: TorrentStorage, torrent_settings: TorrentSettings, logger: SessionLogger | None = None) -> None:
        self._connections: List[PeerConnection] = []
        self._peers_info: dict[Tuple[str, int], PeerInfo] = {}
        self._connecting_peers: set[Tuple[str, int]] = set()
        self._peers_lock = asyncio.Lock()
        
        self._torrent_settings = torrent_settings
        self._torrent_metadata = torrent_metadata
        self._torrent_storage = torrent_storage
        self._peer_id = peer_id
        self._logger = logger
        self._is_downloading = False
        self._is_seeding = False
        self._reconnect_task: Optional[asyncio.Task] = None
        self._optimistic_unchoke_peer: Optional[PeerConnection] = None
        self._regular_choking_task: Optional[asyncio.Task] = asyncio.create_task(self._regular_choking_loop())
        self._optimistic_unchoking_task: Optional[asyncio.Task] = asyncio.create_task(self._optimistic_unchoking_loop())

    async def _reconnect(self):
        while True:
            await asyncio.sleep(self.RECONNECT_INTERVAL)
            if not self._is_downloading and not self._is_seeding:
                return
            try:
                await self.connect_to_peers()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if self._logger:
                    self._logger.log_by_file("peers", f"Peer reconnect cycle failed: {exc}")

    async def _regular_choking_loop(self):
        while True:
            await asyncio.sleep(10)
            peers = await self.get_peers()
            if self._is_downloading:
                peers = sorted(peers, key=lambda peer: peer.get_download_speed(), reverse=True)
            elif self._is_seeding:
                peers = sorted(peers, key=lambda peer: peer.get_upload_speed(), reverse=True)
            else:
                continue

            interested_peers = []
            for peer in peers:
                if peer.is_peer_interested():
                    interested_peers.append(peer)
            regular_unchoke_set = set(interested_peers[:self.REGULAR_UNCHOKE_SLOTS])

            for peer in peers:
                if peer in regular_unchoke_set:
                    if await peer.get_am_choking():
                        await peer.send_unchoke()
                else:
                    if peer is not self._optimistic_unchoke_peer:
                        if not await peer.get_am_choking():
                            await peer.send_choke()

    async def _optimistic_unchoking_loop(self):
        while True:
            await asyncio.sleep(30)
            peers = await self.get_peers()

            if self._is_downloading:
                sorted_peers = sorted(peers, key=lambda peer: peer.get_download_speed(), reverse=True)
            elif self._is_seeding:
                sorted_peers = sorted(peers, key=lambda peer: peer.get_upload_speed(), reverse=True)
            else:
                sorted_peers = peers

            interested_peers = []
            for peer in sorted_peers:
                if peer.is_peer_interested():
                    interested_peers.append(peer)
            regular_unchoke_set = set(interested_peers[:self.REGULAR_UNCHOKE_SLOTS])

            if self._optimistic_unchoke_peer is not None:
                if self._optimistic_unchoke_peer not in regular_unchoke_set:
                    if not await self._optimistic_unchoke_peer.get_am_choking():
                        await self._optimistic_unchoke_peer.send_choke()
                self._optimistic_unchoke_peer = None

            choked_interested_peers = []
            for peer in peers:
                if await peer.get_am_choking() and peer.is_peer_interested():
                    choked_interested_peers.append(peer)
            if not choked_interested_peers:
                continue

            peer_to_unchoke = choice(choked_interested_peers)
            await peer_to_unchoke.send_unchoke()
            self._optimistic_unchoke_peer = peer_to_unchoke


    async def add_peers(self, peers_info: list[tuple[str, int]]):
        async with self._peers_lock:
            for ip, port in peers_info:
                peer_key = (ip, port)
                if peer_key not in self._peers_info:
                    self._peers_info[peer_key] = PeerInfo(ip, port)

    async def add_incoming_connection(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, remote_peer_id: bytes ) -> bool:
        if not self._is_downloading and not self._is_seeding:
            return False

        peer = PeerConnection.from_connection(reader, writer, self._torrent_metadata.info_hash, self._peer_id, self._torrent_storage, self._logger)
        peer_key = (peer._host, peer._port)

        if not await self._reserve_peer(peer_key):
            if self._logger:
                self._logger.log_by_file("peers", f"Cannot accept {peer._host}:{peer._port}; maximum connections reached or peer is already connecting")
            return False

        connected = False
        try:
            await peer.accept_handshake(remote_peer_id)
            if not await peer.start_message_loop():
                return False
            if self._is_seeding:
                await peer.start_seeding()

            async with self._peers_lock:
                self._connections.append(peer)
            connected = True
            return True
        finally:
            async with self._peers_lock:
                self._connecting_peers.discard(peer_key)
                   
            if not connected:
                await peer.close()

    async def connect_to_peers(self):
        if not self._is_downloading and not self._is_seeding:
            return

        candidates = await self._choose_best_connection_candidates()
        tasks = []
        for peer_info in candidates:
            tasks.append(asyncio.create_task(self._connect_to_peer(peer_info)))

        if tasks:
            await asyncio.gather(*tasks)

        if self._reconnect_task is None or self._reconnect_task.done():
            self._reconnect_task = asyncio.create_task(self._reconnect())

    async def get_peers(self) -> List[PeerConnection]:
        await self._remove_closed_connections()
        async with self._peers_lock:
            return list(self._connections)

    async def get_unchoked_peers(self) -> List[PeerConnection]:
        await self._remove_closed_connections()
        unchoked_peers = []
        async with self._peers_lock:
            for peer in self._connections:
                if not await peer.is_peer_choking():
                    unchoked_peers.append(peer)
        return unchoked_peers

    async def get_connection_status(self) -> dict[str, int]:
        await self._remove_closed_connections()
        async with self._peers_lock:
            unchoked_peers = []
            for peer in self._connections:
                if not await peer.is_peer_choking():
                    unchoked_peers.append(peer)
            return {
                "connected": len(self._connections),
                "unchoked": len(unchoked_peers),
                "known": len(self._peers_info),
                "connecting": len(self._connecting_peers),
                "maximum": self._torrent_settings.max_connections,
            }

    async def _choose_best_connection_candidates(self) -> List[PeerInfo]:
        if not self._is_downloading and not self._is_seeding:
            return []

        await self._remove_closed_connections()
        async with self._peers_lock:
            available_slots = len(self._peers_info)
            max_connections = self._torrent_settings.max_connections
            if max_connections > 0:
                available_slots = max_connections - len(self._connections)
                available_slots -= len(self._connecting_peers)
                available_slots = max(0, available_slots)

            candidates = []
            for peer_key, peer_info in self._peers_info.items():
                if peer_key in self._connecting_peers:
                    continue
                if self._is_peer_connected(peer_key):
                    continue
                candidates.append(peer_info)
            #select candidates with the least failed connection attempts
            candidates.sort(key=lambda peer_info: peer_info.failed_connection_attempts)
            selected = candidates[:available_slots]
            for peer_info in selected:
                self._connecting_peers.add((peer_info.ip, peer_info.port))
            return selected

    async def _connect_to_peer(self, peer_info: PeerInfo) -> bool:
        peer_key = (peer_info.ip, peer_info.port)
        peer = PeerConnection.from_address(peer_info.ip, peer_info.port, self._torrent_metadata.info_hash, self._peer_id, self._torrent_storage, self._logger)
        connected = False
        try:
            if not self._is_downloading and not self._is_seeding:
                return False

            if not await peer.connect():
                if self._logger:
                    self._logger.log_by_file("peers", f"Failed to connect to peer {peer._host}:{peer._port}")
                return False

            if not await peer.is_message_loop_running():
                if not await peer.start_message_loop():
                    if self._logger:
                        self._logger.log_by_file("peers", f"Failed to start message loop for peer {peer._host}:{peer._port}")
                    return False
            if self._is_seeding:
                await peer.start_seeding()

            async with self._peers_lock:
                self._connections.append(peer)
            connected = True
            return True
        except Exception as exc:
            if self._logger:
                self._logger.log_by_file("peers", f"Exception connecting to peer {peer._host}:{peer._port} - {exc}")
            return False
        finally:
            async with self._peers_lock:
                self._connecting_peers.discard(peer_key)
                if peer_info is not None and not connected:
                    peer_info.failed_connection_attempts += 1
            if not connected:
                await peer.close()

    async def change_max_connections(self, new_max_connections: int) -> None:
        if new_max_connections < 0:
            raise ValueError("max_connections must be non-negative")

        peers_to_close = []
        async with self._peers_lock:
            old_max_connections = self._torrent_settings.max_connections
            self._torrent_settings.max_connections = new_max_connections
            if new_max_connections > 0:
                while len(self._connections) > new_max_connections:
                    peers_to_close.append(self._connections.pop())

        for peer in peers_to_close:
            await peer.close()

        increased_to_unlimited = new_max_connections == 0 and old_max_connections > 0
        increased_limit = (
            new_max_connections > old_max_connections
            and old_max_connections > 0
        )
        if increased_to_unlimited or increased_limit:
            await self.connect_to_peers()

    async def set_downloading(self, is_downloading: bool) -> None:
        self._is_downloading = is_downloading
        if is_downloading or self._is_seeding:
            return

        if self._reconnect_task is not None:
            self._reconnect_task.cancel()
            await asyncio.gather(self._reconnect_task, return_exceptions=True)
            self._reconnect_task = None

    async def set_seeding(self, is_seeding: bool) -> None:
        self._is_seeding = is_seeding
        if not is_seeding and not self._is_downloading:
            if self._reconnect_task is not None:
                self._reconnect_task.cancel()
                await asyncio.gather(self._reconnect_task, return_exceptions=True)
                self._reconnect_task = None

        async with self._peers_lock:
            connections = list(self._connections)
        if is_seeding:
            for peer in connections:
                await peer.start_seeding()
        else:
            for peer in connections:
                await peer.stop_seeding()

    async def send_have(self, piece_index: int) -> None:
        async with self._peers_lock:
            connections = list(self._connections)
        for peer in connections:
            await peer.send_have(piece_index)
            
    async def _reserve_peer(self, peer_key: Tuple[str, int]) -> bool:
        async with self._peers_lock:
            max_connections = self._torrent_settings.max_connections
            current_connections = len(self._connections)
            reserved_connections = len(self._connecting_peers)
            if max_connections > 0 and current_connections + reserved_connections >= max_connections:
                return False
            if self._is_peer_connected(peer_key) or peer_key in self._connecting_peers:
                return False
            self._connecting_peers.add(peer_key)
            return True

    def _is_peer_connected(self, peer_key: Tuple[str, int]) -> bool:
        for peer in self._connections:
            if (peer._host, peer._port) == peer_key:
                return True
        return False

    async def _remove_closed_connections(self) -> None:
        async with self._peers_lock:
            connections = list(self._connections)

        closed_connections = []
        for peer in connections:
            if not await peer.is_connected():
                closed_connections.append(peer)

        if not closed_connections:
            return

        async with self._peers_lock:
            for peer in closed_connections:
                if peer in self._connections:
                    self._connections.remove(peer)

    async def has_connected_peers(self) -> bool:
        await self._remove_closed_connections()
        async with self._peers_lock:
            return len(self._connections) > 0

    async def close_connections(self):
        if self._reconnect_task is not None:
            self._reconnect_task.cancel()
            await asyncio.gather(self._reconnect_task, return_exceptions=True)
            self._reconnect_task = None

        for task in (self._regular_choking_task, self._optimistic_unchoking_task):
            if task is not None and not task.done():
                task.cancel()
        background_tasks = [
            task for task in (self._regular_choking_task, self._optimistic_unchoking_task)
            if task is not None
        ]
        if background_tasks:
            await asyncio.gather(*background_tasks, return_exceptions=True)
        self._regular_choking_task = None
        self._optimistic_unchoking_task = None
        self._is_downloading = False
        self._is_seeding = False

        async with self._peers_lock:
            connections = list(self._connections)
            self._connections.clear()
            self._connecting_peers.clear()

        for peer in connections:
            await peer.close()
