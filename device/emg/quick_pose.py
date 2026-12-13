"""Align independent DMP yaw frames using a low forward swing from arm-down."""
import math
import statistics
from collections import deque

from . import arm_math as qm


class QuickPose:
    def __init__(self):
        self.down = None
        self.axes = deque(maxlen=4)
        self.message = 'Buong tay thang canh than va giu yen trong giay lat.'

    def update(self, cal, history):
        t = history[-1][0]
        order = (2,1) if cal.swap else (1,2)
        if self.down is None:
            window = [s for s in history if t-s[0] <= .85]
            if len(window) < 8 or t-window[0][0] < .60:
                return False
            refs = []
            for i in order:
                qs = [s[i] for s in window]
                ref = qm.mean(qs)
                if (max(qm.distance(q,ref) for q in qs) > math.radians(2.5)
                        or statistics.median(s[i+2] for s in window) > 7
                        or not .78 <= statistics.median(s[i+4] for s in window) <= 1.22):
                    self.message = f'MPU {i} chua on dinh. Buong tay canh than, giu yen.'
                    return False
                refs.append(ref)
            self.down = refs
            self.message = 'Dua CA tay thang ra truoc 30-40 do roi ha ngay. Khong dung o dinh.'
            return False

        axes, angles = [], []
        for i,ref in zip(order,self.down):
            d = qm.unit(qm.mul(history[-1][i],qm.inv(ref)))
            if d[0] < 0:
                d = tuple(-v for v in d)
            angle = math.degrees(2*math.atan2(qm.norm(d[1:]),d[0]))
            if not 18 <= angle <= 55:
                self.message = ('Dua ca tay thang ra truoc 30-40 do roi ha ngay.' if angle < 18
                                else 'Da nang qua cao. Ha tay va thu lai bang dong tac thap.')
                self.axes.clear()
                return False
            axis = qm.unit(d[1:])
            if abs(axis[2]) > math.sin(math.radians(18)):
                self.message = 'Ha tay, thu lai: giu khuyu thang va tranh van canh tay.'
                self.axes.clear()
                return False
            axes.append(axis)
            angles.append(angle)
        if abs(angles[0]-angles[1]) > 10:
            self.axes.clear()
            self.message = 'Hai MPU xoay lech nhau. Ha tay va nang ca tay voi khuyu thang.'
            return False
        self.axes.append(axes)
        if len(self.axes) < self.axes.maxlen:
            return False
        maps, refs = [], []
        # In ArmLiveV2 coordinates (left, back, up), arm-down -> forward
        # rotates about -X for either arm. Recover an equivalent T-pose reference.
        down = qm.axis_angle((0,1,0),math.radians(90 if cal.side=='L' else -90))
        for i,ref in enumerate(self.down):
            samples = [a[i] for a in self.axes]
            if min(qm.dot(a,samples[0]) for a in samples) < math.cos(math.radians(8)):
                return False
            x,y,_ = map(sum,zip(*samples))
            mapping = qm.axis_angle((0,0,1), math.pi-math.atan2(y,x))
            rest_to_t = qm.mul(qm.inv(mapping),qm.mul(qm.inv(down),mapping))
            maps.append(mapping)
            refs.append(qm.unit(qm.mul(rest_to_t,ref)))
        cal.refs,cal.maps = refs,maps
        cal.revision += 1
        return True
