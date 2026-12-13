"""Cross-origin commands, single acquisition ownership and finalized USB-session exports."""
import http.client
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import zipfile

DEVICE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEVICE))
import web_server as bridge


class BridgeTest(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        shutil.copyfile(DEVICE / 'config_curl.json', root / 'config_curl.json')
        shutil.copytree(DEVICE / 'fixtures', root / 'fixtures')
        self.enterContext(patch.object(bridge, 'ROOT', root))
        self.enterContext(patch.object(bridge, 'options', SimpleNamespace(model=None), create=True))
        self.enterContext(patch.object(bridge, 'worker', None))
        self.server = bridge.ThreadingHTTPServer(('127.0.0.1', 0), bridge.Dashboard)
        self.origin = 'https://team.example'
        self.server.web_origins = {self.origin}
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.addCleanup(self.stop_worker)

    def stop_worker(self):
        if bridge.worker and bridge.worker.is_alive():
            bridge.worker.command('stop')
            bridge.worker.join(timeout=5)

    def request(self, method, path, body=None, **headers):
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            headers = {'Origin':self.origin, 'Content-Type':'application/json', **headers}
            connection.request(method, '/api/'+path, None if body is None else json.dumps(body), headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_origin_and_completed_archive(self):
        status, headers, _ = self.request('OPTIONS','start', **{'Access-Control-Request-Method':'POST'})
        self.assertEqual((status,headers['Access-Control-Allow-Origin']),(204,self.origin))
        status, headers, _ = self.request('POST','start',{'mode':'demo'},Origin='https://other.example')
        self.assertEqual(status,403)
        self.assertNotIn('Access-Control-Allow-Origin',headers)
        self.assertEqual(self.request('GET','health',Host='other.example')[0],403)
        status, _, body = self.request('POST','start',{'mode':'demo'})
        self.assertEqual(status,200)
        session = json.loads(body)['session']
        self.assertEqual(self.request('POST','start',{'mode':'demo'})[0],409)
        self.assertEqual(self.request('POST','stop',{'session':'old'})[0],409)
        deadline = time.monotonic()+8
        while time.monotonic() < deadline:
            if json.loads(self.request('GET','state')[2]).get('window') is not None:
                break
            time.sleep(.1)
        else:
            self.fail('Demo did not produce an EMG window')
        self.assertEqual(self.request('POST','stop',{'session':session})[0],200)
        self.assertTrue(bridge.worker.done.wait(5))
        self.assertEqual(self.request('GET','results?session=old')[0],409)
        status, headers, body = self.request('GET','results?session='+session)
        self.assertEqual((status,headers['Content-Type']),(200,'application/zip'))
        with zipfile.ZipFile(io.BytesIO(body)) as archive:
            self.assertIsNone(archive.testzip())
            meta = json.loads(archive.read('session.json'))
            self.assertEqual((meta['status'],meta['mode']),('completed','demo'))
            self.assertGreater(meta['samples'],0)
            self.assertIn('features.csv',archive.namelist())


if __name__ == '__main__':
    unittest.main()
