"""Serve the built web dashboard and one local USB acquisition session."""
import argparse
import math
import uuid
from dataclasses import replace
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import zipfile
import tempfile
import shutil
import threading
import time
from types import SimpleNamespace
from urllib.parse import urlsplit, parse_qs

import numpy as np

from emg.config import SignalConfig, FatigueConfig
from emg.curl import CurlConfig
from emg.curl_worker import CurlWorker
from emg.recording import json_safe

ROOT = Path(__file__).resolve().parent
DIST = ROOT.parent / 'web' / 'dist'
worker = None
guard = threading.Lock()


def web_origin(value):
    url = urlsplit(value)
    if not url.hostname or url.username is not None or url.password is not None or url.path not in ('', '/') or url.query or url.fragment:
        raise argparse.ArgumentTypeError('Nhập origin chính xác, ví dụ https://emg-muscle-failure.web.app')
    if url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in ('localhost', '127.0.0.1')):
        raise argparse.ArgumentTypeError('Dùng HTTPS cho tên miền của nhóm.')
    return f'{url.scheme}://{url.netloc}'


class Dashboard(SimpleHTTPRequestHandler):
    def is_allowed(self, require_origin=False):
        host = f'127.0.0.1:{self.server.server_port}'
        origin = self.headers.get('Origin')
        if self.headers.get('Host') != host:
            return False
        if origin is None:
            return not require_origin and self.headers.get('Sec-Fetch-Site') != 'cross-site'
        return origin in self.server.web_origins

    def end_headers(self):
        origin = self.headers.get('Origin')
        if origin and self.is_allowed():
            self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Vary', 'Origin')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "frame-ancestors 'self'")
        super().end_headers()

    def do_OPTIONS(self):
        if not self.is_allowed(require_origin=True) or not self.path.startswith('/api/'):
            return self.reply({'error': 'Origin chưa được cho phép'}, 403)
        if self.headers.get('Access-Control-Request-Method') not in ('GET', 'POST'):
            return self.reply({'error': 'Method'}, 405)
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods', 'GET, POST')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def __init__(self, *args, **kw):
        super().__init__(*args, directory=str(DIST), **kw)

    def log_message(self, fmt, *args):
        if '/api/' not in str(args):
            super().log_message(fmt, *args)

    def reply(self, data, status=200):
        payload = json.dumps(json_safe(data), allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if not self.is_allowed():
            return self.reply({'error':'Host'},403)
        path = urlsplit(self.path).path
        if path == '/':
            self.path = '/index.html'
        if not path.startswith('/api/'):
            return super().do_GET()
        if path == '/api/health':
            return self.reply({'protocol': 'emg-team-v8', 'version': 1})
        if path not in ('/api/ports','/api/state','/api/pose','/api/results','/api/overview'):
            return self.reply({'error':'Unknown endpoint'},404)
        if path == '/api/ports':
            from serial.tools import list_ports
            return self.reply([p.device for p in list_ports.comports()])
        w = worker
        if w is None:
            return self.reply({'error':'Chưa có phiên đo'},404) if path == '/api/results' else self.reply({'active': False})
        if path == '/api/results':
            if parse_qs(urlsplit(self.path).query).get('session') != [w.args.key]:
                return self.reply({'error':'Phiên đã thay đổi'},409)
            if not w.done.is_set() or not w.folder:
                return self.reply({'error':'Kết thúc phiên trước khi tải kết quả'},409)
            with tempfile.TemporaryFile() as stream:
                with zipfile.ZipFile(stream,'w',zipfile.ZIP_DEFLATED) as archive:
                    for f in sorted(w.folder.iterdir()):
                        if f.is_file():
                            archive.write(f,f.name)
                self.send_response(200)
                self.send_header('Content-Disposition',f'attachment; filename="{w.folder.name}.zip"')
                self.send_header('Content-Type','application/zip')
                self.send_header('Content-Length',str(stream.tell()))
                self.end_headers()
                stream.seek(0)
                shutil.copyfileobj(stream,self.wfile)
            return
        query = parse_qs(urlsplit(self.path).query)
        session_id = w.args.key
        if path == '/api/state' and session_id and w.done.is_set() and query.get('final') == [session_id]:
            return self.reply({'unchanged':True})
        try:
            same = query.get('session') == [session_id]
            angle_since = float(query['angle'][0]) if same and 'angle' in query else -1.
            feature_since = float(query['feature'][0]) if same and 'feature' in query else -1.
        except ValueError:
            return self.reply({'error':'Invalid time cursor'},400)
        with w.lock:
            if path == '/api/pose':
                if not w.arm or w.done.is_set():
                    return self.reply({})
                now = time.monotonic()
                pose = w.arm.packet(now)
                if pose['state'] == 'LIVE':
                    from emg import arm_math as qm
                    upper, fore = (qm.rotate(pose[key], (1.,0.,0.)) for key in ('upper','fore'))
                    pose['imu_angle'] = math.degrees(math.atan2(qm.norm(qm.cross(upper,fore)), qm.dot(upper,fore)))
                    pose.update(host_ms=now*1000, sample_ms=w.arm.received*1000,
                                device_time=w.arm.device_time, session=session_id, preparing=w.preparing,
                                gaps=w.pose_gaps)
                return self.reply(pose)
            if path == '/api/overview':
                if not w.done.is_set():
                    return self.reply({'error':'Phiên đang đo'},409)
                idx,raw,filtered = w.engine.trace.snapshot()
                return self.reply(dict(trace=list(zip(idx/(w.engine.fs or 1),raw,filtered)),
                    trajectory=list(w.monitor.trajectory),time=w.engine.time))
            if path != '/api/state':
                return self.reply({}, 404)
            e,m = w.engine,w.monitor
            idx,raw,filtered = e.trace.snapshot()
            angles = []
            for row in reversed(m.trajectory):
                if row[0] <= angle_since:
                    break
                angles.append(row)
            trends, waterfall = [], []
            for row,spectrum in zip(reversed(e.feature_history),reversed(e.spectra)):
                t = row['TimeSec']
                if t <= feature_since:
                    break
                valid = row['Valid']
                usable = valid and row['RMS'] >= m.c.min_emg_rms_counts
                trends.append((t,row['RMS'] if valid else None,row['MAV'] if valid else None,
                               row['MNF'] if usable else None,row['MDF'] if usable else None))
                if t >= e.time-60:
                    waterfall.append((t,spectrum))
            band = (e.last_f >= e.c.BandHz[0]) & (e.last_f <= e.c.BandHz[1])
            fields = ('RMS','MAV','Mean','Minimum','Maximum','Std','VAR','WL','IEMG',
                      'Skewness','Kurtosis','MDF','MNF','BandPower','SpectralEntropy',
                      'PSDMinimum','PSDMaximum','PSDStd')
            preparing = w.preparing and not w.done.is_set()
            ready = preparing and w.can_begin()
            message = m.message
            if preparing and w.countdown is not None:
                left = max(0, math.ceil(w.countdown-time.monotonic()))
                message = f'Bắt đầu EMG sau {left} giây.' if left else 'Đang chờ ESP32 xác nhận bật ADC.'
            elif ready:
                message = 'IMU đã LIVE. Cầm tạ khi sẵn sàng rồi bấm Bắt đầu EMG.'
            elif preparing and w.arm and w.arm.cal.maps:
                message = 'Đang chờ cặp mẫu IMU mới và đồng bộ.'
            elif w.args.mode == 'live' and not preparing and not w.done.is_set():
                if not e.samples:
                    message = 'Chờ gói EMG đầu tiên từ ESP32.'
                elif not w.rest_acquired:
                    message = 'Đang thu EMG · Duỗi tay cạnh thân 2 giây để bắt đầu đếm rep.'
                else:
                    message = 'Đang thu EMG · ' + m.message
            data = dict(preparing=preparing,emgReady=ready and w.countdown is None,active=not w.done.is_set(),mode=w.args.mode,time=e.time,error=w.error,
                        session=session_id, message=message,stage="IMU" if preparing else m.state,angle=m.angle,
                        trace=[idx/(e.fs or 1),raw,filtered], trajectory=angles[::-1],
                        trends=trends[::-1], waterfall=waterfall[::-1],gap=m.c.imu_gap_sec,
                        hop=e.c.HopSec,target=m.c.target_peak_deg,
                        spectrum=[e.last_f[band],e.last_p[band]],window=e.latest.get('TimeSec'),
                        features={k:e.latest.get(k) for k in fields},
                        reps=list(m.reps),quality=dict(e.quality,BadCRC=w.decoder.bad_crc),
                        imu=w.imu.valid.copy(),imuDiscarded=w.imu.discarded.copy(),folder=w.folder.name if w.folder else '', created=w.rec.meta.get('created_utc') if w.rec else None, rating=w.last_rating,imuMissing=w.imu.missing.copy(),
                        orientations=[rows[-1] if rows else None for rows in w.imu.rows])
        if not data['active'] and w.rec:
            meta = w.rec.meta
            fields = ('status', 'stop_reason', 'counted_reps', 'usable_emg_reps', 'trend_eligible_reps',
                      'first_combined_trend_rep', 'first_combined_trend_rep_end_sec', 'samples', 'analysis_fs')
            data['summary'] = {key:meta.get(key) for key in fields}
            fit_path = w.folder / 'xu_rms.json'
            if fit_path.is_file():
                data['rmsFit'] = json.loads(fit_path.read_text(encoding='utf-8'))
        self.reply(data)

    def do_POST(self):
        global worker
        if not self.is_allowed(require_origin=True):
            return self.reply({'error':'Origin'},403)
        if self.headers.get_content_type() != 'application/json':
            return self.reply({'error':'Lệnh cần JSON'},415)
        try:
            size = int(self.headers.get('Content-Length',0))
            if not 1 <= size <= 1024:
                raise ValueError('Kích thước lệnh không hợp lệ')
            body=json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise ValueError('Lệnh cần một đối tượng JSON')
            with guard:
                if self.path == '/api/start':
                    if worker and worker.is_alive():
                        return self.reply({'error':'Phiên đang chạy'},409)
                    mode=body['mode']
                    if mode not in ('demo','live'):
                        raise ValueError('Chế độ không hợp lệ')
                    port=body.get('port','')
                    if mode=='live':
                        from serial.tools import list_ports
                        if port not in [p.device for p in list_ports.comports()]:
                            raise ValueError('Chọn cổng CH340 đang kết nối')
                    subject, load = body.get('subject', ''), body.get('load')
                    if not isinstance(subject,str) or len(subject)>40:
                        raise ValueError('Mã người tập tối đa 40 ký tự')
                    if load is not None and (type(load) not in (int,float) or not math.isfinite(load) or load < 0):
                        raise ValueError('Tải phải là một số không âm')
                    args=SimpleNamespace(key=uuid.uuid4().hex,mode=mode,port=port,file=ROOT/'fixtures/demo.bin',duration=600,
                        speed=1,headless=True,output=ROOT/'recordings',web_pose=True,model=options.model,
                        subject=subject,load_kg=load)
                    cc=CurlConfig(**json.loads((ROOT/'config_curl.json').read_text()))
                    worker=CurlWorker(args,replace(SignalConfig(),HistorySec=600.,ViewSec=max(30,cc.max_rep_sec+2)),FatigueConfig(),cc)
                    worker.start()
                    return self.reply({'ok':True, 'session':args.key})
                elif not worker or worker.done.is_set():
                    raise ValueError('Chưa có phiên đo')
                elif body.get('session') != worker.args.key:
                    return self.reply({'error':'Phiên đã thay đổi. Kiểm tra lại trước khi gửi lệnh.'},409)
                elif self.path == '/api/emg':
                    with worker.lock:
                        if not worker.can_begin():
                            raise ValueError('Cần hoàn tất tham chiếu và có cặp mẫu IMU mới ở trạng thái LIVE.')
                        if worker.countdown is None:
                            worker.countdown = time.monotonic()+3
                elif self.path == '/api/stop':
                    worker.command('stop')
                elif self.path in ('/api/quick','/api/tpose','/api/lower','/api/forward','/api/reset'):
                    with worker.lock:
                        if not worker.preparing or worker.countdown is not None:
                            raise ValueError('Chỉ lấy tham chiếu trong thời gian chuẩn bị IMU.')
                        if not worker.arm:
                            raise ValueError('Đang mở cảm biến')
                        if worker.args.mode != 'live':
                            raise ValueError('Chỉ lấy tham chiếu thủ công khi đo thật')
                        cmd = self.path.split('/')[-1]
                        message = worker.arm.command(dict(command=cmd,side='R',swap=False),time.monotonic())
                    return self.reply({'ok':True,'message':message})
                elif self.path == '/api/borg':
                    score = body['score']
                    if type(score) is not int or not 0 <= score <= 10:
                        raise ValueError('Nhập số nguyên Borg CR10 từ 0 đến 10')
                    if not worker.rate(score):
                        raise ValueError('Cần rep thật có EMG hợp lệ để lưu Borg')
                else:
                    return self.reply({},404)
            self.reply({'ok':True})
        except (ValueError,KeyError,TypeError,OSError,ImportError) as exc:
            self.reply({'error':str(exc)},400)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--http-port',type=int,default=8765)
    parser.add_argument('--allow-origin', type=web_origin, action='append', default=[], help='Origin Web được phép kết nối, có thể lặp lại')
    parser.add_argument('--model',type=Path)
    options=parser.parse_args()
    if not (DIST/'v8.html').exists():
        parser.error('Chạy npm ci và npm run build trong web trước.')
    server=ThreadingHTTPServer(('127.0.0.1',options.http_port),Dashboard)
    server.web_origins = set(options.allow_origin) | {f'http://127.0.0.1:{server.server_port}'}
    print('Web được phép: ' + ', '.join(sorted(server.web_origins)),flush=True)
    print(f'Mở http://127.0.0.1:{options.http_port}',flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if worker and worker.is_alive():
            worker.command('stop')
            worker.join()
