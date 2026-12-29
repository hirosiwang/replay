import os
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from http.server import ThreadingHTTPServer

from live_server import Bridge, Handler, HOST, live_page


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.bridge = Bridge(self.path)
        self.assertIn('status', self.bridge.poll())
        self.watch = self.path / 'watch.txt'
        self.state = self.path / 'state.tsv'
        self.publish()

    def publish(self, payload="key\tA\nsymbol\tEURUSD.s\nsymbol\tXAUUSD.s"):
        nonce = self.watch.read_text().splitlines()[0]
        self.state.write_text(f'watch\t{nonce}\n{payload}\nend\n')

    def test_switch_account(self):
        (self.path/'series.tsv').write_text('key\tA\nbar\t240\t123\nend\n')
        (self.path/'history.tsv').write_text('key\tA\npast\t42\nend\n')
        self.assertEqual(self.bridge.poll()['past'], [['42']])
        self.assertEqual(self.bridge.poll()['bar'], [['240','123']])
        self.publish('key\tB\nsymbol\tEURUSD.s')
        new = self.bridge.poll()
        self.assertEqual(new['key'], [['B']])
        self.assertNotIn('past', new)
        self.assertNotIn('bar', new)

    def test_heartbeat_and_reconnect(self):
        os.utime(self.state,(1,1))
        self.assertIn('status', self.bridge.poll())
        self.publish('offline')
        self.assertIn('断线', self.bridge.poll()['status'])
        self.publish()
        self.assertIn('symbol',self.bridge.poll())
        self.state.write_text('key\tbroken')
        self.assertIn('status',self.bridge.poll())
        self.publish()
        self.assertIn('status',Bridge(self.path).poll())

    def test_symbol_allowlist(self):
        self.bridge.poll()
        self.bridge.poll('XAUUSD.s')
        self.assertEqual(self.watch.read_text().splitlines()[1],'XAUUSD.s')
        self.bridge.poll('bad\nmore')
        self.assertEqual(self.watch.read_text().splitlines()[1],'XAUUSD.s')

    def test_http(self):
        with ThreadingHTTPServer((HOST,0),Handler) as server:
            server.bridge = self.bridge
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                for route,headers,status in [
                    ('/snapshot',{},404),
                    ('/snapshot',{'X-Zhuke':'view'},200),
                    ('/snapshot',{'X-Zhuke':'view','Origin':'https://example.com'},403),
                    ('/',{'Host':'evil.test'},403),('/order',{},404),('/',{},200),
                ]:
                    conn=HTTPConnection(HOST,server.server_port)
                    conn.request('GET',route,headers=headers)
                    self.assertEqual(conn.getresponse().status,status)
                    conn.close()
            finally:
                server.shutdown()

    def test_read_only(self):
        html = live_page().decode()
        self.assertNotIn('id="regularTicket"', html)
        self.assertNotIn('id="long"', html)
        ea=(Path(__file__).resolve().parents[1]/'mt4/ZhukeBridge.mq4').read_text()
        self.assertIn('input bool EnableExecution=false;', ea)
        self.assertIn('id="unlock" disabled',html)
