import tempfile
import unittest
from pathlib import Path

from replay import discover, discover_files, PERIODS


class FeedTest(unittest.TestCase):
    def test_dynamic_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for source, suffix, price in [('Broker A', '.s', 2), ('Broker B', '', 3)]:
                folder = root / source / 'GBPUSD'
                folder.mkdir(parents=True)
                (folder.parent / 'settings.toml').write_text('timezone = "UTC"')
                for period in PERIODS:
                    step = period // 60
                    rows = [f'2025.01.{h//24+1:02d},{h%24:02d}:00,{price},{price},{price},{price},1'
                            for h in range(0, 340, step)]
                    (folder / f'GBPUSD{suffix}{period}.csv').write_text('\n'.join(rows))
            (root / 'empty').mkdir()
            bad = root / 'Broker A' / 'US500'
            bad.mkdir()
            (bad / 'US50060.csv').touch()
            with self.assertRaisesRegex(ValueError, '缺少周期'):
                discover_files(bad)
            feeds = discover(root)
            self.assertEqual([(f['source'], f['symbol'], f['rows'][0][4]) for f in feeds],
                             [('Broker A', 'GBPUSD', 2), ('Broker B', 'GBPUSD', 3)])
