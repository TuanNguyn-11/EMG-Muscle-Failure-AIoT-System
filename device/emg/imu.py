"""IMV1 DMP telemetry; no Unity axis mapping or joint-angle assumptions."""
from dataclasses import dataclass
import math
import struct
import zlib
import numpy as np

IMU_BODY = struct.Struct('<4sBBHIIIQQI4f3h3h')
assert IMU_BODY.size == 68

@dataclass
class ImuPacket:
    sensor: int
    flags: int
    session: int
    seq: int
    epoch: int
    read_us: int
    origin_us: int
    discarded: int
    quaternion: tuple
    accel: tuple
    gyro: tuple

    @classmethod
    def decode(cls, data):
        v = IMU_BODY.unpack_from(data)
        return cls(*v[2:10], tuple(v[10:14]), tuple(v[14:17]), tuple(v[17:20]))


def encode_imu(*, sensor=0, flags=3, session=1, seq=0, epoch=1, read_us=20000,
               origin_us=0, discarded=0, quaternion=(1., 0., 0., 0.),
               accel=(0, 0, 16384), gyro=(0, 0, 0)):
    b = IMU_BODY.pack(b'IMV1', 1, sensor, flags, session, seq, epoch, read_us,
                      origin_us, discarded, *quaternion, *accel, *gyro)
    return b + struct.pack('<I', zlib.crc32(b))


class ImuHistory:
    def __init__(self):
        self.rows = [[], []]
        self.last_seq = [None, None]
        self.epochs = [None, None]
        self.session = self.origin_us = None
        self.missing = [0, 0]
        self.valid = [0, 0]
        self.discarded = [0, 0]
        self.previous_time = [-math.inf, -math.inf]

    def accept(self, p):
        if p.sensor not in (0, 1):
            raise ValueError('Unknown IMU sensor')
        if self.session is None:
            self.session, self.origin_us = p.session, p.origin_us
        if p.session != self.session or p.origin_us != self.origin_us:
            raise ValueError('IMU session/origin changed; start a new recording')
        i = p.sensor
        if len(self.rows[0])+len(self.rows[1]) >= 200000:
            raise ValueError('IMU safety limit reached; start a new recording')
        t = (p.read_us-p.origin_us)/1e6
        if t < 0 or t <= self.previous_time[i]:
            raise ValueError('IMU timestamps are negative or not increasing')
        previous = self.last_seq[i]
        if previous is not None and p.seq <= previous:
            raise ValueError('IMU duplicate/out-of-order sequence')
        missed = p.seq if previous is None else p.seq-previous-1
        self.missing[i] += missed
        good = (p.flags & 3) == 3 and (p.flags & ~3) == 0
        q = np.asarray(p.quaternion, dtype=float)
        norm = np.linalg.norm(q)
        good = bool(good and np.all(np.isfinite(q)) and .8 <= norm*norm <= 1.2)
        angles = [math.nan]*3
        if good:
            q /= norm
            w, x, y, z = q
            angles = np.degrees([math.atan2(2*(w*x+y*z), 1-2*(x*x+y*y)),
                                 math.asin(np.clip(2*(w*y-z*x), -1, 1)),
                                 math.atan2(2*(w*z+x*y), 1-2*(y*y+z*z))]).tolist()
            self.valid[i] += 1
        # Epoch and sequence gaps explicitly break plotted lines.
        gap = bool(missed or (previous is not None and self.epochs[i] != p.epoch) or
                   (previous is not None and t-self.previous_time[i] > .2))
        row = dict(Sensor=i, Location=('upper_arm', 'forearm')[i], Sequence=p.seq,
                   TimeSec=t, DeviceReadUs=p.read_us, OriginUs=p.origin_us,
                   Session=p.session, Epoch=p.epoch, Flags=p.flags, Valid=good,
                   SequenceMissing=missed, FifoDiscarded=p.discarded,
                   PlotGap=gap, Qw=float(q[0]), Qx=float(q[1]), Qy=float(q[2]), Qz=float(q[3]),
                   AccelX=int(p.accel[0]), AccelY=int(p.accel[1]), AccelZ=int(p.accel[2]),
                   GyroX=int(p.gyro[0]), GyroY=int(p.gyro[1]), GyroZ=int(p.gyro[2]),
                   RollDeg=angles[0], PitchDeg=angles[1], YawDeg=angles[2])
        # Retain only compact plot fields in RAM; complete records are written to CSV.
        self.rows[i].append((t, *angles, good, gap))
        self.last_seq[i], self.epochs[i], self.previous_time[i] = p.seq, p.epoch, t
        self.discarded[i] = p.discarded
        return row

    def snapshot(self):
        return dict(rows=[np.asarray(r, dtype=float).reshape((-1, 6)) for r in self.rows],
                    received=[len(r) for r in self.rows], valid=self.valid.copy(),
                    missing=self.missing.copy(), discarded=self.discarded.copy())
