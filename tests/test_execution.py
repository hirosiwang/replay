import concurrent.futures
import json
import tempfile
import threading
import time
import unittest
from http.client import HTTPConnection
from pathlib import Path
from http.server import ThreadingHTTPServer

from live_server import Bridge, Handler, HOST
from trade import validate


class ExecutionTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        self.bridge=Bridge(self.root)
        self.bridge.poll()
        self.order=['123','EURUSD.s','0','0.02','1700000000','1.10000','0','0']
        self.data={
            'watch':[[self.bridge.nonces[0]]], 'symbol':[['EURUSD.s']],
            'account':[['42','TEST','0']], 'key':[['TEST|42|EURUSD.s']],
            'execution':[['1','40','50','1']],
            'quote':[['EURUSD.s','5','1.10000','1.10010','1700000000','1e-05','100000','0.01','0','0','0','0.01']],
            'order':[self.order]}
        self.req=dict(account=['42','TEST','0'],symbol='EURUSD.s',action='open',ticket='0',
                      kind=0,price='1.10010',qty='0.02',sl='1.09',tp='1.11')
        self.publish()

    def publish(self):
        text=''.join(k+'\t'+'\t'.join(row)+'\r\n' for k,rows in self.data.items() for row in rows)
        (self.root/'state.tsv').write_bytes((text+'end\r\n').encode())

    def test_market_and_pending(self):
        for i,price in enumerate(['1.10010','1.10000','1.09960','1.10050','1.10060','1.09950']):
            req=dict(self.req,kind=i,price=price,sl='0',tp='0')
            self.assertEqual(validate(self.data,req)[5],str(i))
            with self.assertRaises(ValueError):
                validate(self.data,dict(req,price='1.10005' if i>=2 else '1.09900'))

    def test_deny(self):
        for kwargs in [dict(qty='0'),dict(qty='0.015'),dict(qty='41'),dict(qty='NaN'),
                       dict(sl='1.10050'),dict(tp='1.10020'),dict(tp='1.123456'),
                       dict(symbol='USDJPY'),dict(account=['42','TEST','2']),dict(kind=-1)]:
            with self.assertRaises(ValueError):
                validate(self.data,dict(self.req,**kwargs))
        self.data['execution'][0][-1]='0'
        with self.assertRaises(ValueError):
            validate(self.data,self.req)

    def test_manage(self):
        req=dict(self.req,original=self.order.copy(),ticket='123',action='close',price='1.10000')
        for qty in ['0.01','0.02']:
            validate(self.data,dict(req,qty=qty))
        for kwargs in [dict(qty='0.03'),dict(action='cancel'),dict(ticket='999')]:
            with self.assertRaises(ValueError):
                validate(self.data,dict(req,**kwargs))
        validate(self.data,dict(req,action='modify'))
        self.order[2]='2'
        with self.assertRaises(ValueError):
            validate(self.data,req)
        validate(self.data,dict(req,action='cancel',kind=2,original=self.order))
        validate(self.data,dict(req,action='modify',kind=2,original=self.order,price='1.09900'))

    def test_recheck(self):
        for mode in ['stale','switch','locked','expiry']:
            self.setUp()
            rid=self.bridge.trade('preview',self.req)['id']
            if mode=='stale': self.data['quote'][0][3]='1.10120'
            if mode=='switch': self.data['account'][0][0]='43'
            if mode=='locked': self.data['execution'][0][0]='0'
            if mode=='expiry': self.bridge.execution.preview=(rid,0,self.req,[])
            self.publish()
            with self.assertRaises(ValueError):
                self.bridge.trade('confirm',{'id':rid})
            self.assertFalse((self.root/'command.tsv').exists())

    def test_duplicate_and_receipt(self):
        rid=self.bridge.trade('preview',self.req)['id']
        cmd=self.root/'command.tsv'
        self.assertFalse(cmd.exists())
        def submit(_):
            try:
                return self.bridge.trade('confirm',{'id':rid})['ok']
            except ValueError:
                return False
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            self.assertEqual(sum(pool.map(submit,range(2))),1)
        fields=cmd.read_text().strip().split('\t')
        self.assertEqual(len(fields),19)
        self.assertEqual(fields[3:11],['42','TEST','0','EURUSD.s','open','0','0','0.02'])
        cmd.unlink()
        self.assertEqual(self.bridge.poll()['receipt']['state'],'waiting')
        for code,state in [('128','unknown'),('130','error'),('0','ok')]:
            (self.root/'result.tsv').write_text(f'{rid}\t100\t{code}\t1.10010\nend\n')
            self.assertEqual(self.bridge.poll()['receipt']['state'],state)
        self.bridge.trade('ack',{'id':rid})
        self.assertFalse(submit(0))

    def test_next_action_after_reply(self):
        rid=self.bridge.trade('preview',self.req)['id']
        self.bridge.trade('confirm',{'id':rid})
        (self.root/'command.tsv').unlink()
        for code in ['128','0']:
            (self.root/'result.tsv').write_text(f'{rid}\t123\t{code}\t1.1\nend\n')
            req=dict(self.req,action='modify',price='1.10000',original=self.order,ticket='123')
            if code=='128':
                with self.assertRaises(ValueError):
                    self.bridge.trade('preview',req)
            else:
                self.assertIn('id',self.bridge.trade('preview',req))
                self.assertIsNone(self.bridge.execution.status())

    def test_split_and_cancel(self):
        req=dict(self.req,action='split',qty='0.01',ticket='123',original=self.order,price='1.10000')
        with self.assertRaises(ValueError):
            validate(self.data,req)
        self.data['splitVersion']=[['1']]
        validate(self.data,req)
        for args in [dict(qty='0.02'),dict(qty='0.005'),dict(tp='0',sl='0'),dict(tp='1.09')]:
            with self.assertRaises(ValueError):
                validate(self.data,dict(req,**args))
        self.order[7]='1.10500'
        with self.assertRaises(ValueError):
            validate(self.data,req)
        self.order[2]='1'
        self.order[7]='1.08'
        req.update(kind=1,sl='1.12',tp='1.09')
        validate(self.data,req)
        plan=['123','0.01','1.12','1.09','0']
        self.data['plan']=[plan]
        with self.assertRaises(ValueError):
            validate(self.data,req)
        validate(self.data,dict(req,action='unsplit',plan=plan,qty='0.02'))

    def test_http_guard(self):
        with ThreadingHTTPServer((HOST,0),Handler) as server:
            server.bridge=self.bridge
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                origin=f'http://{HOST}:{server.server_port}'
                for site,token,status in [('https://other.test',self.bridge.token,403),
                                          (origin,'invalid',403),(origin,self.bridge.token,200)]:
                    c=HTTPConnection(HOST,server.server_port)
                    c.request('POST','/preview',json.dumps(self.req),
                              {'Origin':site,'Content-Type':'application/json','X-Zhuke':token})
                    response=c.getresponse()
                    self.assertEqual(response.status,status)
                    if status==200:self.assertIn('id',json.load(response))
                    c.close()
            finally:
                server.shutdown()
