from random import choice
from typing import Optional

from TorrentSession.peers.peer_connection import PeerConnection

async def select_next_piece(bitfield: bytes, piece_count: int, peers: list[PeerConnection], requested_pieces: set[int]) -> Optional[int]:
    # get the rarest piece from connected, unchoked peers
    piece_occs = [0] * piece_count
    byte_count = (piece_count + 7) // 8

    for peer in peers:
        if not await peer.is_connected() or await peer.is_peer_choking():
            continue

        peer_bitfield = await peer.get_bitfield()
        if peer_bitfield is None or len(peer_bitfield) < byte_count:
            continue

        for byte_index in range(byte_count):
            peer_byte = peer_bitfield[byte_index]
            local_byte = bitfield[byte_index] if byte_index < len(bitfield) else 0
            for bit_offset in range(8):
                piece_index = byte_index * 8 + bit_offset
                if piece_index >= piece_count:
                    break
                #0x8 is 10000000 in binary
                mask = 0x80 >> bit_offset
                if (peer_byte & mask) and not (local_byte & mask):
                    piece_occs[piece_index] += 1

    for piece_idx in requested_pieces:
        if 0 <= piece_idx < piece_count:
            piece_occs[piece_idx] = 0

    min_occurrences = None
    rarest_candidates = []
    for piece_index, occurrences in enumerate(piece_occs):
        if occurrences == 0:
            continue
        if min_occurrences is None or occurrences < min_occurrences:
            min_occurrences = occurrences
            rarest_candidates = [piece_index]
        elif occurrences == min_occurrences:
            rarest_candidates.append(piece_index)

    return choice(rarest_candidates) if rarest_candidates else None

async def select_peers_for_piece(piece_index: int, peers: list[PeerConnection], max_peers: int ) -> Optional[list[PeerConnection]]:
    peers_with_piece = []
    for peer in peers:
        if not await peer.is_connected():
            continue
        if peer.can_download_piece(piece_index):
            peers_with_piece.append(peer)

    if not peers_with_piece:
        return None

    peers_with_piece.sort(key=lambda p: p.get_requested_block_count())
    least_busy = peers_with_piece[0].get_requested_block_count()
    best_peers = [
        p for p in peers_with_piece
        if p.get_requested_block_count() == least_busy
    ]
    selected = []
    for peer in peers_with_piece:
        if len(selected) >= max_peers:
            break
        if peer in best_peers or len(selected) < max(1, max_peers // 2):
            selected.append(peer)
    return selected or [choice(peers_with_piece)]
