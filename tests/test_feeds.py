import tempfile
import unittest
from pathlib import Path

from replay import load_feed, discover, discover_files, PERIODS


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

    def test_isolated_daily_extreme(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / 'USDJPY'
            folder.mkdir()
            for period in PERIODS:
                rows = [f'2025.01.{h//24+1:02d},{h%24:02d}:00,157,158,156.871,157,1'
                        for h in range(0, 340, period // 60)]
                (folder / f'USDJPY{period}.csv').write_text('\n'.join(rows))
            daily = folder / 'USDJPY1440.csv'
            original = daily.read_text()
            settings = {'timezone': 'UTC'}
            daily.write_text(original.replace('02,00:00,157,158,156.871', '02,00:00,157,158,156.875'))
            self.assertEqual(load_feed(folder, settings)['rows'][24][3], 156.871)
            self.assertIn('156.875', daily.read_text())
            for bad in ['157,158,156.95,157', '157,158,156.871,157.001']:
                daily.write_text(original.replace('02,00:00,157,158,156.871,157', '02,00:00,' + bad))
                with self.assertRaisesRegex(ValueError, '不一致'):
                    load_feed(folder, settings)
