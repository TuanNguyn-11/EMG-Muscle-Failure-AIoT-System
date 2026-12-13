"""Synthetic fixture for software checks only; not recorded human EMG."""
import numpy as np
from .protocol import encode
from .imu import encode_imu


def write_demo(path, fs=20000):
    rng = np.random.default_rng(20261112)
    imu_next = 0.02
    seq = 0
    length = 6+10*2.8+2
    with open(path, "wb") as f:
        for first in range(0, int(length*fs), 500):
            t = (first+np.arange(500))/fs
            burst = np.floor((t-6)/2.8).astype(int)
            active = (burst >= 0) & (burst < 10) & ((t-6) % 2.8 < 1.6)
            freq = np.where(burst < 6, 120., 90.)
            amp = np.where(active, 120., 3.)
            x = 2048+amp*(np.sin(2*np.pi*freq*t)+.3*np.sin(2*np.pi*(freq+35)*t)) + rng.normal(0, 2, len(t))
            raw = np.clip(np.rint(x), 0, 4095).astype(np.uint16)
            f.write(encode(raw, first=first, fs=fs, session=20261112,
                           read_us=round((t[-1]+1/fs)*1e6), fs_estimate=fs))
            while imu_next <= (first+500)/fs:
                for sensor in (0, 1):
                    angle = .5*np.sin(2*np.pi*.3*imu_next)*(1 if sensor == 0 else 1.8)
                    q = (np.cos(angle/2), 0., np.sin(angle/2), 0.)
                    f.write(encode_imu(sensor=sensor, seq=seq, session=20261112,
                                       read_us=round(imu_next*1e6), quaternion=q,
                                       accel=(int(16384*np.sin(angle)), 0, int(16384*np.cos(angle))),
                                       gyro=(0, int(200*np.cos(2*np.pi*.3*imu_next)), 0)))
                imu_next += .02
                seq += 1
    return length
