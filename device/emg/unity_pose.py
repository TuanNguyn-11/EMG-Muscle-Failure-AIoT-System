"""ArmLiveV2 calibration over paired IMV1 records and loopback UDP."""
import csv
import json
import math
import socket
import time
import uuid
from collections import deque

from . import arm_math as qm
from .arm_calibration import Calibration, forward_angles
from .quick_pose import QuickPose

WAIT = {'BIAS': 'Buong tay va bam Quick calibration. Che do 3 buoc can cho DMP on dinh.',
        'STEP1': 'Buong tay va bam Quick calibration. Che do 3 buoc: bam Step 1 o T-pose.',
        'STEP2': 'Ha CA tay thang sang ben ~45 do, giu yen, bam Step 2.',
        'STEP3': 'Tro ve T-pose, dua ca tay ra truoc ngang vai, long ban tay up, bam Step 3.',
        'LIVE': 'LIVE', 'STALE': 'Cho cap MPU moi va dong bo.'}


class ArmPose:
    def __init__(self, skew):
        self.skew = skew
        self.cal = Calibration()
        self.quick = None
        self.rows = [None, None]
        self.used = [-1, -1]
        self.epochs = [None, None]
        self.history = deque(maxlen=160)
        self.ready = False
        self.start = None
        self.device_time = 0.
        self.received = -math.inf
        self.latest = None
        self.count = 0
        self.good_at = [-math.inf, -math.inf]

    def invalidate(self):
        if self.quick:
            self.quick.axes.clear()
        self.history.clear()
        self.latest = None
        self.received = -math.inf

    def accept(self, row, now):
        self.count += 1
        i = row['Sensor']
        t = row['TimeSec']
        self.device_time = max(self.device_time, t)
        if self.epochs[i] not in (None, row['Epoch']):
            self.cal.reset()
            self.quick = None
            self.start = t
            self.ready = False
            self.rows = [None, None]
            self.invalidate()
        self.epochs[i] = row['Epoch']
        self.rows[i] = row
        self.good_at[i] = now if row['Valid'] else -math.inf
        if row['PlotGap'] or not row['Valid']:
            self.invalidate()
            return
        if any(r is None or r['Sequence'] <= u for r, u in zip(self.rows, self.used)):
            return
        a, b = self.rows
        if not all(r['Valid'] and not r['PlotGap'] for r in self.rows) or abs(a['TimeSec']-b['TimeSec']) > self.skew:
            self.invalidate()
            return
        self.used = [r['Sequence'] for r in self.rows]
        t = max(a['TimeSec'], b['TimeSec'])
        if self.start is None:
            self.start = t
        qs = [tuple(r['Q'+k] for k in 'wxyz') for r in self.rows]
        accel = [math.sqrt(sum(r['Accel'+k]**2 for k in 'XYZ')) / 16384 for r in self.rows]
        speeds = [0., 0.]
        if self.history:
            last = self.history[-1]
            dt = t-last[0]
            if 0 < dt <= .12:
                speeds = [math.degrees(qm.distance(q, p))/dt for q,p in zip(qs,last[1:3])]
            else:
                self.invalidate()
        self.history.append((t, *qs, *speeds, *accel))
        self.received = now
        self.latest = qs
        if not self.ready and t-self.start >= 5.:
            try:
                self.cal.stable(self.history,t)
                self.ready = True
            except ValueError:
                pass
        if self.quick and self.quick.update(self.cal,self.history):
            self.quick = None
            self.ready = True
        return qs

    def state(self, now):
        if self.latest is None or now-self.received > .15:
            return 'STALE'
        if self.quick:
            return 'SWING' if self.quick.down else 'REST'
        if not self.ready:
            return 'BIAS'
        return 'LIVE' if self.cal.maps else 'STEP3' if self.cal.pending else 'STEP2' if self.cal.refs else 'STEP1'

    def command(self, data, now):
        cmd = data.get('command')
        if cmd == 'quick':
            side, swap = data.get('side'), data.get('swap')
            if side not in ('R','L') or type(swap) is not bool:
                raise ValueError('Cau hinh tay khong hop le.')
            self.cal.reset()
            self.cal.side,self.cal.swap = side,swap
            self.quick = QuickPose()
            self.history.clear()
            return 'Da bat Quick. Theo doi REST, SWING va LIVE.'
        if cmd in ('bias','reset'):
            self.cal.reset()
            self.quick = None
            self.history.clear()
            if cmd == 'bias':
                self.ready = False
                self.start = self.device_time
            return 'Da xoa hieu chuan. Bam Quick khi tay dang buong.'
        if self.state(now) in ('STALE','BIAS'):
            raise ValueError('Chờ hai IMU gửi dữ liệu mới và ổn định rồi thử lại.')
        if self.quick:
            raise ValueError('Reset de doi sang hieu chuan 3 buoc.')
        return self.cal.capture(cmd, self.history, self.device_time, data.get('side'), data.get('swap'))

    def settings(self):
        return {k:getattr(self.cal,k) for k in ('refs','maps','pending','lower_pair','side','swap','revision')}

    def restore(self, saved):
        for k in self.settings():
            setattr(self.cal,k,saved[k])
        self.ready = bool(self.cal.refs)

    def reference_hint(self, state):
        if state not in ('STEP1', 'STEP3'):
            return None
        try:
            pair = self.cal.stable(self.history, self.device_time)
            stability = 'Đã giữ ổn định.'
        except ValueError as error:
            pair = self.latest[::-1] if self.cal.swap else self.latest
            stability = str(error)
        if state == 'STEP1':
            window = [f for f in self.history if self.device_time-f[0] <= 1.]
            values = []
            for index in ((2, 1) if self.cal.swap else (1, 2)):
                samples = [f[index] for f in window]
                center = qm.mean(samples)
                values.append(max(math.degrees(qm.distance(q, center)) for q in samples))
            return (f'Độ dao động khi giữ tay: bắp tay {values[0]:.1f}°, cẳng tay {values[1]:.1f}° '
                    f'(mỗi đoạn ≤ 3°). {stability}')
        (upper, u_axis), (fore, f_axis) = [
            forward_angles(ref, q, self.cal.side) for ref, q in zip(self.cal.refs, pair)]
        diff = abs(upper-fore)
        if min(upper, fore) < 70 or max(upper, fore) > 110:
            hint = 'Đưa cả tay ngang vai về trước đến gần 90°.'
        elif max(u_axis, f_axis) > 8:
            hint = 'Trở về chữ T rồi quét tay ngang về trước, lòng bàn tay úp, tránh xoắn tay.'
        elif diff > 10:
            hint = 'Duỗi khuỷu để hai đoạn tay cùng hướng.'
        else:
            hint = 'Góc đạt yêu cầu.'
        return (f'Góc quay từ chữ T: bắp tay {upper:.1f}°, cẳng tay {fore:.1f}° (70–110°). '
                f'Chênh {diff:.1f}° (≤ 10°). Lệch trục quay: {u_axis:.1f}° / {f_axis:.1f}° '
                f'(≤ 8° mỗi đoạn). {hint} {stability}')

    def packet(self, now):
        state = self.state(now)
        mask = sum(1 << i for i,t in enumerate(self.good_at) if now-t <= .15)
        upper,fore = self.cal.rotations(self.latest) if state=='LIVE' else (qm.IDENTITY,)*2
        span = self.history[-1][0]-self.history[0][0] if len(self.history)>1 else 0.
        angles = None
        if state == 'STEP2':
            pair = self.latest[::-1] if self.cal.swap else self.latest
            angles = [qm.lowering_tilt(ref, q)[1] for ref, q in zip(self.cal.refs, pair)]
        return dict(version=2,state=state,reference_hint=self.reference_hint(state),lower_angles=angles,message=self.quick.message if self.quick and state!='STALE' else WAIT[state],side=self.cal.side,swap=self.cal.swap,
                    calibration=self.cal.revision,mask=mask,upper=upper,fore=fore,
                    hz=(len(self.history)-1)/span if span else 0.,age_ms=min(999999,int(1000*(now-self.received))) if self.latest else 999999)


class UnityLink:
    def __init__(self, port, command_port, mode):
        self.socket = socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
        try:
            self.socket.bind(('127.0.0.1',command_port))
            self.socket.setblocking(False)
        except OSError:
            self.socket.close()
            raise
        self.target = ('127.0.0.1',port)
        self.source = 'serial' if mode=='live' else mode
        self.session = uuid.uuid4().hex
        self.seq = 0
        self.next_send = 0.
        self.ack = {}
        self.cache = {}

    def tick(self, pose, playback=False):
        now = time.monotonic()
        for _ in range(12):
            try:
                raw,_ = self.socket.recvfrom(2048)
            except (BlockingIOError,ConnectionResetError):
                break
            try:
                cmd = json.loads(raw)
                if not isinstance(cmd,dict) or cmd.get('session')!=self.session:
                    continue
                key = cmd.get('id')
                if not isinstance(key,str) or not 1<=len(key)<=80:
                    continue
            except (UnicodeError,ValueError,RecursionError):
                continue
            if key not in self.cache:
                try:
                    if playback:
                        raise ValueError('Phat lai moc hieu chuan da luu.')
                    message = pose.command(cmd,now)
                    ok = True
                except ValueError as err:
                    message,ok = str(err),False
                if len(self.cache)>=64:
                    self.cache.pop(next(iter(self.cache)))
                self.cache[key] = dict(ack_id=key,ack_ok=ok,ack_message=message)
            self.ack = self.cache[key]
        if now>=self.next_send:
            self.seq += 1
            packet = dict(pose.packet(now),session=self.session,seq=self.seq,source=self.source,**self.ack)
            try:
                self.socket.sendto(json.dumps(packet,allow_nan=False).encode(),self.target)
            except (BlockingIOError,ConnectionResetError,ConnectionRefusedError):
                pass
            self.next_send = now+1/30

    def close(self):
        self.socket.close()


def replay_settings(folder):
    path = folder/'arm_calibration.csv'
    if not path.exists():
        return None
    with path.open(encoding='utf-8',newline='') as f:
        return {int(r['ImuRow']):json.loads(r['Calibration']) for r in csv.DictReader(f)}
