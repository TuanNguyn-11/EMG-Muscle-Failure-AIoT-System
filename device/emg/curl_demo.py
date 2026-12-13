"""Deterministic synthetic exercise, including one deliberately rejected rep."""
import numpy as np
from scipy.spatial.transform import Rotation as R
from .protocol import encode
from .imu import encode_imu


def motion(t):
    # Hold extended for calibration, move to 20°, then eight full curls.
    if t < 3:
        return 0.,0.,-1,False
    if t < 4:
        return 20*(t-3),0.,-1,False
    rep = int((t-4)//5.8)
    u = (t-4)%5.8
    if rep >= 8:
        return 20.,0.,-1,False
    ascent = 2.0 if rep < 4 else 2.8
    descent = 2.0
    if u < ascent:
        angle = 20+100*(1-np.cos(np.pi*u/ascent))/2
    elif u < ascent+descent:
        angle = 20+100*(1+np.cos(np.pi*(u-ascent)/descent))/2
    else:
        angle = 20.
    upper = 24*np.sin(np.pi*min(1,u/(ascent+descent))) if rep == 1 else 0.
    return angle,upper,rep,u<ascent+descent


def write_curl_demo(path,fs=20000,arm_setup=False):
    rng = np.random.default_rng(20261128)
    next_imu,seq = .02,0
    sid = 20261128
    phase = 0.
    prefix = 5. if arm_setup else 0.
    length = 53. + prefix
    with open(path,'wb') as f:
        for first in range(0,int(length*fs),500):
            t = (first+np.arange(500))/fs
            m = [motion(float(v)-prefix) for v in t]
            rep = np.array([v[2] for v in m])
            active = np.array([v[3] for v in m])
            freq = np.where(rep>=4,90.,125.)
            phi = phase+2*np.pi*np.cumsum(freq)/fs
            phase = phi[-1]
            amp = np.where(active,110.,3.)
            raw = np.rint(2048+amp*(np.sin(phi)+.25*np.sin(1.37*phi))+rng.normal(0,2,len(t))).astype(np.uint16)
            f.write(encode(raw,first=first,fs=fs,session=sid,
                           read_us=round((first+500)/fs*1e6),fs_estimate=fs))
            while next_imu <= (first+500)/fs+1e-9:
                angle,upper,_,_ = motion(next_imu-prefix)
                ru = R.from_euler('x',upper,degrees=True)
                # Different arbitrary sensor mounts exercise neutral cancellation.
                mounts = [R.from_euler('xyz',[15,7,-12],degrees=True),
                          R.from_euler('xyz',[-9,18,20],degrees=True)]
                segments = (ru, ru * R.from_euler('y',angle,degrees=True))
                if arm_setup:
                    # Low forward swing with independent DMP yaw origins.
                    swing = np.interp(next_imu,[1.5,2.2,2.9],[0,35,0])
                    shoulder = (R.from_euler('x',-swing,degrees=True)
                                * R.from_euler('y',-90,degrees=True) * ru)
                    segments = (shoulder, R.from_euler('x',-angle,degrees=True) * shoulder)
                for sensor,seg in enumerate(segments):
                    world = R.from_euler('z',(35,-70)[sensor] if arm_setup else 0,degrees=True)
                    q = world * seg * mounts[sensor]
                    x,y,z,w = q.as_quat()
                    f.write(encode_imu(sensor=sensor,seq=seq,session=sid,
                                       read_us=round(next_imu*1e6),quaternion=(w,x,y,z)))
                seq += 1
                next_imu += .02
    return length
