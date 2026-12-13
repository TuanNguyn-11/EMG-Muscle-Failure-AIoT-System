"""Serial/replay worker for the two-button curl workflow."""
from dataclasses import asdict
from collections import deque
import math
from pathlib import Path
import queue
import threading
import time
import traceback
import numpy as np
from .engine import Engine
from .protocol import Decoder
from .imu import ImuHistory, ImuPacket
from .recording import Recording
from .curl import CurlMonitor
from .research import RmsProfile


class CurlWorker(threading.Thread):
    def __init__(self, args, signal_config, legacy_config, curl_config):
        super().__init__(name='curl-acquisition', daemon=False)
        self.args, self.c, self.d = args, signal_config, legacy_config
        self.engine = Engine(signal_config, legacy_config)
        self.monitor = CurlMonitor(curl_config)
        self.profile = RmsProfile()
        self.last_rating = ''
        if getattr(args, 'model', None):
            from .borg_model import BorgModel
            self.monitor.model = BorgModel(args.model)
        self.decoder, self.imu = Decoder(), ImuHistory()
        self.lock = threading.Lock()
        self.commands = queue.Queue()
        self.stop_event, self.done = threading.Event(), threading.Event()
        self.started = False
        self.error = ''
        self.message = 'Sẵn sàng. Duỗi tay thoải mái trước khi bấm Bắt đầu.'
        self.folder = self.rec = None
        self.stop_reason = ''
        self.last_imu_host = [None,None]
        self._last_crc = 0
        self.unity = None
        self.arm = None
        self.saved_poses = None
        self.arm_revision = -1
        self.rest_acquired = False
        self.initial_zero = None
        self.pose_gaps = 0
        self.demo_step = 0
        self.preparing = args.mode == 'live'
        self.countdown = None

    def command(self, kind):
        if kind in ('start','stop'):
            self.commands.put(kind)

    def rate(self, value):
        # Freeze the rep identity at key press, before the acquisition thread advances.
        with self.lock:
            if self.done.is_set() or not self.monitor.reps or self.args.mode != 'live':
                return
            row = self.monitor.reps[-1]
            if not row['Valid']:
                return
            self.commands.put(('borg', row['Rep'], self.engine.time, int(value)))
            return True

    def _commands(self):
        while True:
            try:
                kind = self.commands.get_nowait()
            except queue.Empty:
                return
            if isinstance(kind, tuple):
                _, rep, timestamp, value = kind
                if self.rec and 0 <= value <= 10:
                    self.rec.row('borg.csv', dict(Rep=rep, TimeSec=timestamp, CR10=value))
                    self.last_rating = f'Đã lưu Borg {value} cho rep {rep}'
                continue
            if kind == 'stop':
                self.stop_reason = 'user_stop'
                self.stop_event.set()
            elif kind == 'start' and not self.started:
                self.started = True

    def snapshot(self):
        with self.lock:
            e, m = self.engine, self.monitor
            indices, raw, filtered = e.trace.snapshot()
            return dict(last_rating=self.last_rating, started=self.started, done=self.done.is_set(), error=self.error,
                        time=e.time, fs=e.fs, samples=e.samples, message=self.message,
                        stage=m.state if self.started else 'WAIT_START', guidance=m.message,
                        angle=m.angle, upper=m.upper_deviation,
                        reps=[r.copy() for r in m.reps], trajectory=list(m.trajectory),
                        features=list(e.feature_history), indices=indices, raw=raw, filtered=filtered,
                        quality=dict(e.quality, BadCRC=self.decoder.bad_crc), imu=self.imu.snapshot(),
                        imu_stale=[self.started and not self.done.is_set() and self.args.mode=='live' and
                                   (v is None or time.monotonic()-v > .5) for v in self.last_imu_host])

    def _write_reps(self, rows):
        for row in rows:
            self.rec.row('reps.csv', row)
            self.rec.event('rep_evaluated', row['EndSec'], time.monotonic()-self.host_start,
                           rep=row['Rep'], assessment=row['Assessment'], reasons=row['Reasons'])

    def _arm_imu(self, row):
        from . import arm_math as qm
        arm = self.arm
        now = time.monotonic()
        previous = arm.latest
        pair = arm.accept(row, now)
        if previous is not None and (arm.latest is None or (pair is not None and len(arm.history) == 1)):
            self.pose_gaps += 1
        if self.saved_poses is not None and arm.count in self.saved_poses:
            saved = self.saved_poses[arm.count]
            arm.restore(saved)
            self.initial_zero = saved.get('curl_zero')
        if self.args.mode == 'demo' and pair and not self.demo_step:
            arm.command(dict(command='quick', side='R', swap=False), now)
            self.demo_step = 1
        if self.arm_revision != arm.cal.revision:
            import json
            settings = arm.settings()
            if self.initial_zero:
                settings['curl_zero'] = self.initial_zero
            if self.rec:
                self.rec.row('arm_calibration.csv', dict(ImuRow=arm.count, TimeSec=row['TimeSec'],
                             Calibration=json.dumps(settings, allow_nan=False)))
            self.arm_revision = arm.cal.revision
            # Discard unfinished motion and consecutive trend history across calibrations.
            old = self.monitor
            self.monitor = CurlMonitor(old.c)
            self.monitor.reps, self.monitor.trajectory, self.monitor.model = old.reps, old.trajectory, old.model
            self.rest_acquired = False
            if self.initial_zero:
                from scipy.spatial.transform import Rotation
                self.monitor.neutral, self.monitor.upper_zero = Rotation.from_quat(self.initial_zero)
                self.rest_acquired = True
                self.monitor.state = 'MONITORING'
                self.monitor.message = 'Đang thu EMG. Bắt đầu nâng tạ.'
                self.initial_zero = None
        m = self.monitor
        if not arm.cal.maps:
            m.state = 'ARM_SETUP'
            m.message = arm.quick.message if arm.quick else 'Lấy tham chiếu theo Bước 1 → 2 → 3 trên Web, hoặc chọn hiệu chuẩn nhanh.'
            return None
        if pair is None:
            if arm.latest is None:
                m.bad_data('imu_pair_invalid_or_skew')
                if m.trajectory and m.trajectory[-1][3]:
                    return m._trajectory(row['TimeSec'], math.nan, math.nan, math.nan, False)
            return None
        rotations = arm.cal.rotations(pair)
        if not self.rest_acquired:
            m.state = 'CALIBRATING'
            m.message = 'Hạ tay duỗi cạnh thân và giữ yên 2 giây để bắt đầu đếm rep.'
            side = -1 if arm.cal.side == 'R' else 1
            # Both segments must point down to within 25 degrees before curl zeroing.
            if any(qm.rotate(q,(side,0.,0.))[2] > -math.cos(math.radians(25)) for q in rotations):
                m.zero.clear()
                return None
        if self.preparing and self.rest_acquired:
            return None
        ordered = arm.rows[::-1] if arm.cal.swap else arm.rows
        angle = None
        for i,(raw,q) in enumerate(zip(ordered,rotations)):
            aligned = dict(raw, Sensor=i, Qw=q[0], Qx=q[1], Qy=q[2], Qz=q[3])
            angle = m.accept_imu(aligned)
        self.rest_acquired = m.neutral is not None
        return angle

    def _packet(self, p):
        if isinstance(p, ImuPacket):
            with self.lock:
                if self.engine.session is not None and p.session != self.engine.session:
                    raise ValueError('EMG/IMU session mismatch')
                row = self.imu.accept(p)
                self.last_imu_host[p.sensor] = time.monotonic()
                angle = self._arm_imu(row) if self.arm else self.monitor.accept_imu(row)
                reps = self.monitor.evaluate_ready(self.engine)
            self.rec.row('imu.csv',row)
            if angle is not None:
                self.rec.row('angles.csv',angle)
            self._write_reps(reps)
            return
        if self.imu.session is not None and p.session != self.imu.session:
            raise ValueError('EMG/IMU session mismatch')
        with self.lock:
            before = self.engine.quality['GapEvents']
            rows = self.engine.accept(p)
            self.profile.add(p, self.engine)
            if self.engine.quality['GapEvents'] != before:
                self.monitor.bad_data('emg_packet_gap')
            if self.engine.quality['SampleRateMismatch']:
                self.monitor.bad_data('emg_rate_mismatch')
            # A rep cannot bridge an IMU outage even when EMG continues.
            latest_imu = self.monitor.previous_time
            if latest_imu is not None and self.engine.time-latest_imu > self.monitor.c.imu_gap_sec:
                self.monitor.bad_data('imu_stale')
            reps = self.monitor.evaluate_ready(self.engine)
        self.rec.row('packets.csv',dict(FirstSample=p.first,Count=len(p.raw),DeviceReadUs=p.read_us,
                     FsEstimateHz=p.fs_estimate,ADCOverflow=p.overflow,Session=p.session,Flags=p.flags))
        for values, _, _ in rows:
            # The legacy detector is unused; only signal features are exported.
            self.rec.row('features.csv',{k:v for k,v in values.items() if k not in
                         ('FatigueState','FatigueUsable','BaselineReady','EMGBurstCount',
                          'CandidateStreak','MNFDrop','MDFDrop','RMSRatio','MAVRatio','EverDetected')})
        self._write_reps(reps)
        if self.c.ExportRawCSV and len(p.raw):
            for i, raw in enumerate(p.raw):
                self.rec.row('raw.csv',dict(SampleIndex=p.first+i,TimeSec=(p.first+i)/self.engine.fs,
                             RawADC=int(raw),FilteredADC=float(self.engine.filtered[-len(p.raw)+i])))

    def can_begin(self):
        return bool(self.preparing and self.arm and self.arm.state(time.monotonic()) == 'LIVE')

    def prepare_live(self, port):
        port.write(b'I')
        last_packet = time.monotonic()
        seen = False
        while not self.stop_event.is_set():
            self._commands()
            if self.stop_event.is_set():
                return False
            chunk = port.read(min(8192, max(1, port.in_waiting)))
            with self.lock:
                for packet in self.decoder.feed(chunk):
                    if not isinstance(packet, ImuPacket):
                        raise ValueError('Cần nạp firmware hỗ trợ khởi động IMU riêng.')
                    self._arm_imu(self.imu.accept(packet))
                    del self.imu.rows[packet.sensor][:-2]
                    seen = True
                    last_packet = time.monotonic()
                if self.countdown is not None:
                    if not self.can_begin():
                        self.countdown = None
                    elif time.monotonic() >= self.countdown:
                        break
            if time.monotonic()-last_packet > (5 if seen else 60):
                raise TimeoutError('Không nhận được gói IMU. Kiểm tra firmware và kết nối USB.')
        if self.stop_event.is_set():
            return False
        port.write(b'E')
        marker = b'#EMG_STARTED\n'
        tail = b''
        deadline = time.monotonic()+5
        while time.monotonic() < deadline:
            self._commands()
            if self.stop_event.is_set():
                return False
            tail = (tail + port.read(1))[-len(marker):]
            if tail == marker:
                break
        else:
            raise TimeoutError('ESP32 chưa xác nhận bật ADC.')
        with self.lock:
            from .unity_pose import ArmPose
            if self.rest_acquired and self.arm_revision == self.arm.cal.revision:
                self.initial_zero = [q.as_quat().tolist() for q in (self.monitor.neutral, self.monitor.upper_zero)]
            settings = self.arm.settings()
            self.arm = ArmPose(self.monitor.c.pair_skew_sec)
            self.arm.restore(settings)
            self.arm_revision = -1
            self.imu = ImuHistory()
            self.decoder = Decoder()
            self.rest_acquired = False
            self.preparing = False
            self.countdown = None
        return True

    def run(self):
        source = port = None
        try:
            if self.args.headless:
                self.command('start')
            while not self.started and not self.stop_event.is_set():
                self._commands()
                self.stop_event.wait(.05)
            if self.stop_event.is_set():
                return
            self.host_start = time.monotonic()
            from .unity_pose import ArmPose, UnityLink, replay_settings
            if self.args.mode == 'replay' and Path(self.args.file).name == 'capture.bin':
                self.saved_poses = replay_settings(Path(self.args.file).parent)
            if getattr(self.args, 'unity_port', None):
                self.unity = UnityLink(self.args.unity_port, self.args.unity_command_port, self.args.mode)
            if getattr(self.args, 'web_pose', False) or self.unity or self.saved_poses is not None:
                self.arm = ArmPose(self.monitor.c.pair_skew_sec)
            if self.args.mode == 'live':
                import serial
                self.message = 'Đang kết nối CH340 và khởi tạo DMP. Giữ hai cảm biến yên.'
                port = serial.Serial(port=None,baudrate=self.c.BaudRate,timeout=.05,write_timeout=1)
                port.dtr = port.rts = False
                port.port = self.args.port
                port.open()
                if self.stop_event.wait(2):
                    return
                port.write(b'X')
                self.stop_event.wait(.1)
                port.reset_input_buffer()
                if not self.prepare_live(port):
                    return
                source = port
            else:
                source = Path(self.args.file).open('rb')
                self.message = 'Dữ liệu mô phỏng' if self.args.mode=='demo' else 'Đang phát lại dữ liệu'
            self.host_start = time.monotonic()
            self.rec = Recording(self.args.output,self.args.mode,self.args.port if self.args.mode=='live' else self.args.file,self.c,self.d)
            self.folder = self.rec.folder
            self.rec.meta.update(software='EMG Curl System 8', arm_calibration='ArmLiveV2 quick or three poses' if self.arm else None, curl_config=asdict(self.monitor.c),
                                 subject_id=getattr(self.args, 'subject', ''),
                                 load_kg=getattr(self.args, 'load_kg', None),
                                 model_file=str(getattr(self.args, 'model', '') or ''),
                                 assessment_method='matched ascent RMS and MDF trend; MAV, MNF and ascent time reported separately')
            self.rec.meta.pop('fatigue_config',None)
            self.rec.write_json('session.json',self.rec.meta)
            self.rec.event('session_start',0.,0.)
            print(f'Đang ghi: {self.folder}',flush=True)
            last_valid = last_flush = next_replay = time.monotonic()
            while not self.stop_event.is_set():
                self._commands()
                if self.stop_event.is_set():
                    break
                if self.unity:
                    self.unity.tick(self.arm, self.saved_poses is not None or self.args.mode == 'demo')
                chunk = source.read(min(65536,max(1,source.in_waiting)) if port is not None else 1044)
                if not chunk and port is None:
                    self.stop_reason = 'end_of_file'
                    break
                if chunk:
                    if self.rec.raw_file.write(chunk) != len(chunk):
                        raise OSError('Short capture write')
                    with self.lock:
                        packets = self.decoder.feed(chunk)
                        if self.decoder.bad_crc != self._last_crc:
                            self.monitor.bad_data('emg_or_unknown_crc')
                            self._last_crc = self.decoder.bad_crc
                    for p in packets:
                        self._packet(p)
                        if not isinstance(p,ImuPacket):
                            last_valid = time.monotonic()
                            if self.engine.time >= self.args.duration:
                                self.stop_reason = 'duration_limit'
                                self.stop_event.set()
                                break
                            if port is None and self.args.speed > 0:
                                next_replay += len(p.raw)/self.engine.fs/self.args.speed
                                self.stop_event.wait(max(0,next_replay-time.monotonic()))
                if port is not None and time.monotonic()-last_valid > (60 if not self.engine.samples else 5):
                    raise TimeoutError('Không nhận được EMG hợp lệ. Kiểm tra COM, firmware, baud 921600.')
                if time.monotonic()-last_flush > 1:
                    self.rec.flush()
                    last_flush = time.monotonic()
            self._commands()
        except Exception as ex:
            self.error = f'{type(ex).__name__}: {ex}'
            self.stop_reason = 'error'
            if self.folder:
                (self.folder/'error.txt').write_text(traceback.format_exc(),encoding='utf-8')
            print(self.error,flush=True)
        finally:
            if self.unity is not None:
                self.unity.close()
            if port is not None:
                try:
                    if port.is_open:
                        port.write(b'X')
                except Exception:
                    pass
            try:
                if source is not None:
                    source.close()
                elif port is not None:
                    port.close()
            except Exception as ex:
                self.error = self.error or f'Close error: {ex}'
            try:
                if self.rec:
                    with self.lock:
                        if self.decoder.truncated:
                            self.monitor.bad_data('truncated_capture_tail')
                        final_reps = self.monitor.finish(self.engine)
                    self._write_reps(final_reps)
                    self.rec.event('session_end',self.engine.time,time.monotonic()-self.host_start,
                                   reason=self.stop_reason,error=self.error)
                    self.rec.write_json('xu_rms.json', self.profile.fit(self.monitor.reps, self.engine.fs))
                    summary = self.monitor.summary()
                    summary.update(status='error' if self.error else 'completed',error=self.error,
                                   stop_reason=self.stop_reason or 'stopped',samples=self.engine.samples,
                                   duration_sample_time_sec=self.engine.time,analysis_fs=self.engine.fs,
                                   device_session=self.engine.session,
                                   quality=dict(self.engine.quality,BadCRC=self.decoder.bad_crc,
                                                TruncatedFrame=self.decoder.truncated),
                                   imu_received=[len(x) for x in self.imu.rows],imu_valid=self.imu.valid,
                                   imu_sequence_missing=self.imu.missing,imu_fifo_discarded=self.imu.discarded)
                    self.rec.finish(summary)
            except Exception as ex:
                self.error = self.error or f'Save error: {ex}'
            finally:
                try:
                    if self.rec:
                        self.rec.close()
                except Exception as ex:
                    self.error = self.error or f'Close recording error: {ex}'
                finally:
                    self.done.set()
