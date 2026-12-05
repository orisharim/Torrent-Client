import asyncio
import unittest

from TorrentSession.torrent_session import TorrentSession


class _Storage:
    async def get_uploaded_bytes(self):
        return 0


class TorrentSessionSpeedTests(unittest.IsolatedAsyncioTestCase):
    async def test_cancelled_speed_sampler_clears_last_rates(self):
        session = object.__new__(TorrentSession)
        session._is_downloading = True
        session._is_seeding = False
        session._torrent_storage = _Storage()
        session._current_download_speed = 2.71 * 1024 * 1024
        session._current_upload_speed = 0.5 * 1024 * 1024

        sampler = asyncio.create_task(session._calculate_download_speed())
        await asyncio.sleep(0)
        sampler.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await sampler

        self.assertEqual(session._current_download_speed, 0)
        self.assertEqual(session._current_upload_speed, 0)
