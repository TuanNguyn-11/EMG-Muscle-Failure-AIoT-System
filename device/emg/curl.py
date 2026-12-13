"""IMU cycles, per-ascent EMG and rolling within-set trends.

No failure labels are generated here. All thresholds are experimental.
Quaternions on the wire are wxyz; SciPy is deliberately used in xyzw order.
"""
from dataclasses import dataclass, asdict
from collections import deque
import math
import numpy as np
from scipy.spatial.transform import Rotation as R
from .dsp import features
from .curl_trend import CurlTrend



@dataclass(frozen=True)
class CurlConfig:
    zero_hold_sec: float = 2.
    zero_stability_deg: float = 2.
    min_excursion_deg: float = 25.
    reversal_deg: float = 5.
    phase_min_sec: float = .20
    bottom_hold_sec: float = .40
    target_peak_deg: float = 140.
    target_tolerance_deg: float = 15.
    upper_max_deg: float = 30.
    off_axis_max_deg: float = 25.
    pair_skew_sec: float = .025
    imu_gap_sec: float = .12
    max_rep_sec: float = 30.
    min_emg_rms_counts: float = 20.

    trend_window_reps: int = 5
    trend_min_reps: int = 4
    trend_match_deg: float = 15.0
    trend_rms_rise_pct: float = 15.0
    trend_mdf_drop_pct: float = 10.0

    def validate(self):
        if (type(self.trend_window_reps) is not int or type(self.trend_min_reps) is not int
                or not 3 <= self.trend_min_reps <= self.trend_window_reps):
            raise ValueError('Trend needs integer counts with 3 <= minimum <= window')

        if not all(math.isfinite(v) and v > 0 for v in asdict(self).values()):
            raise ValueError('Configuration values must be positive and finite')
        if self.min_excursion_deg <= self.reversal_deg or self.max_rep_sec <= 2*self.phase_min_sec:
            raise ValueError('Invalid excursion or duration limits')


def rotation(row):
    return R.from_quat([row['Qx'], row['Qy'], row['Qz'], row['Qw']])


def twist_angle(delta, axis):
    q = delta.as_quat()
    if q[3] < 0:
        q = -q
    proj = float(np.dot(q[:3], axis))
    angle = math.degrees(2*math.atan2(proj, q[3]))
    twist = R.from_rotvec(axis*math.radians(angle))
    residual = math.degrees((delta*twist.inv()).magnitude())
    return angle, residual


class CurlMonitor:
    def __init__(self, config=None):
        self.c = config or CurlConfig()
        self.c.validate()
        self.state = 'CALIBRATING'
        self.message = 'Duỗi tay thoải mái, giữ yên 2 giây để lấy mốc 0°.'
        self.latest = [None, None]
        self.used_seq = [-1, -1]
        self.zero = []
        self.neutral = self.upper_zero = self.axis = None
        self.previous_time = None
        self.anchor = None
        self.pending = deque()
        self.reps = []
        self.phase = 'bottom'
        self.last_motion = None
        self.peak = self.low = None
        self.motion_issues = set()
        self.off_axis = 0.
        self.trend = CurlTrend(self.c)
        self.model = None
        self.angle = math.nan
        self.upper_deviation = math.nan
        self.trajectory = deque(maxlen=30000)

    def bad_data(self, reason):
        if reason.startswith('emg_'):
            self.motion_issues.add(reason)
        else:
            self.phase = 'bottom'
            self.anchor = self.low = self.peak = None
            self.motion_issues.clear()
            self.angle = math.nan
            self.trend.clear()
        if self.neutral is None:
            self.zero.clear()

    def accept_imu(self, row):
        self.latest[row['Sensor']] = row
        if not row['Valid'] or row['PlotGap']:
            self.bad_data('imu_invalid_or_gap')
        if any(v is None for v in self.latest):
            return None
        a, b = self.latest
        if a['Sequence'] <= self.used_seq[0] or b['Sequence'] <= self.used_seq[1]:
            return None
        self.used_seq = [a['Sequence'], b['Sequence']]
        t = max(a['TimeSec'], b['TimeSec'])
        if (not a['Valid'] or not b['Valid'] or a['PlotGap'] or b['PlotGap'] or
                abs(a['TimeSec']-b['TimeSec']) > self.c.pair_skew_sec):
            self.bad_data('imu_pair_invalid_or_skew')
            return self._trajectory(t, math.nan, math.nan, math.nan, False)
        if self.previous_time is not None and t-self.previous_time > self.c.imu_gap_sec:
            self.bad_data('imu_time_gap')
        self.previous_time = t
        upper, wrist = rotation(a), rotation(b)
        relative = upper.inv()*wrist
        if self.neutral is None:
            # Bound the entire hold to a fixed pose; slow creep must not calibrate.
            if self.zero and max(math.degrees((upper*self.zero[0][1].inv()).magnitude()),
                                 math.degrees((wrist*self.zero[0][2].inv()).magnitude())) > self.c.zero_stability_deg:
                self.zero.clear()
            self.zero.append((t, upper, wrist))
            if t-self.zero[0][0] >= self.c.zero_hold_sec:
                self.upper_zero = R.concatenate([v[1] for v in self.zero]).mean()
                wrist_zero = R.concatenate([v[2] for v in self.zero]).mean()
                self.neutral = self.upper_zero.inv()*wrist_zero
                self.zero.clear()
                self.state = 'MONITORING'
                self.message = 'Bắt đầu gập–duỗi. Bộ đếm hoạt động từ chu kỳ đầu.'
            return self._trajectory(t, math.nan, 0., math.nan, False)
        delta = relative*self.neutral.inv()
        upper_dev = math.degrees((upper*self.upper_zero.inv()).magnitude())
        if self.axis is None and math.degrees(delta.magnitude()) >= self.c.min_excursion_deg:
            vector = delta.as_rotvec()
            self.axis = vector / np.linalg.norm(vector)
        if self.axis is None:
            angle, off_axis = math.degrees(delta.magnitude()), 0.
        else:
            angle, off_axis = twist_angle(delta, self.axis)
            if math.isfinite(self.angle):
                angle += 360 * round((self.angle-angle)/360)
        if math.isfinite(self.angle):
            angle = .65*angle+.35*self.angle
        self.angle, self.upper_deviation = angle, upper_dev
        self.track((t, angle, upper_dev, off_axis))
        return self._trajectory(t, angle, upper_dev, off_axis, True)

    def track(self, point):
        self.last_motion = point
        t, angle, upper, off = point
        c = self.c
        if self.anchor is None:
            self.anchor = point
            self.floor_angle = angle
        if self.phase == 'bottom':
            self.floor_angle = min(self.floor_angle, angle)
            if angle <= self.floor_angle+.25:
                self.anchor = point
            if angle-self.anchor[1] >= c.reversal_deg:
                self.phase = 'rising'
                self.peak = point
                self.upper_max = max(self.anchor[2], upper)
                self.off_axis = max(self.anchor[3], off)
            return
        self.upper_max = max(self.upper_max, upper)
        self.off_axis = max(self.off_axis, off)
        if t-self.anchor[0] > c.max_rep_sec:
            self.bad_data('motion_timeout')
            return
        if self.phase == 'rising':
            if angle > self.peak[1]:
                self.peak = point
            if self.peak[1]-angle >= c.reversal_deg:
                if (self.peak[1]-self.anchor[1] < c.min_excursion_deg or
                        self.peak[0]-self.anchor[0] < c.phase_min_sec):
                    self.phase = 'bottom'
                    self.floor_angle = angle
                    self.anchor = point
                    return
                self.low = point
                self.phase = 'falling'
            return
        if angle < self.low[1]-.15:
            self.low = point
        turned = angle-self.low[1] >= c.reversal_deg
        settled = abs(angle-self.low[1]) < 1.5 and t-self.low[0] >= c.bottom_hold_sec
        settled = settled and self.low[1] <= self.anchor[1]+c.reversal_deg
        if not (turned or settled):
            return
        if self.peak[1]-self.low[1] < c.min_excursion_deg or self.low[0]-self.peak[0] < c.phase_min_sec:
            if turned:
                self.phase = 'rising'
                if angle > self.peak[1]:
                    self.peak = point
            return
        self.pending.append((self.anchor, self.peak, self.low, self.upper_max,
                                 self.off_axis, set(self.motion_issues)))
        self.motion_issues.clear()
        self.anchor = self.low if turned else point
        self.floor_angle = self.anchor[1]
        self.phase = 'bottom'
        if turned:
            self.track(point)

    def _trajectory(self, t, angle, upper, off_axis, valid):
        row = dict(TimeSec=t, ElbowDeg=angle, UpperDeviationDeg=upper,
                   OffAxisDeg=off_axis, Valid=valid, HingeLocked=self.axis is not None,
                   State=self.state)
        self.trajectory.append((t, angle, upper, valid))
        return row

    def evaluate_ready(self, engine, force=False):
        output = []
        while self.pending:
            candidate = self.pending[0]
            end = candidate[2][0]
            if not force and (not math.isfinite(engine.time) or engine.time < end):
                break
            self.pending.popleft()
            row = self.evaluate(candidate, engine)
            self.reps.append(row)
            output.append(row)
        return output

    def evaluate(self, candidate, engine):
        bottom, top, end, upper, off, issues = candidate
        ascent = top[0]-bottom[0]
        rom = top[1]-bottom[1]
        values, clip = self._emg(engine, bottom[0], top[0], issues)
        if values['RMS'] < self.c.min_emg_rms_counts:
            issues.add('emg_below_floor')
        quality = not issues
        peak_rms = mean_rms = peak_time = math.nan
        if quality:
            lo, hi = np.searchsorted(engine.indices, np.ceil(np.array([bottom[0],top[0]])*engine.fs))
            x = engine.filtered[lo:hi]
            width = max(1, round(.05*engine.fs))
            energy = np.r_[0., np.cumsum(x*x)]
            envelope = np.sqrt(np.maximum(energy[width:]-energy[:-width], 0.)/width)
            index = int(np.argmax(envelope))
            peak_rms = float(envelope[index])
            peak_time = float((engine.indices[lo]+index+(width-1)/2)/engine.fs)
            mean_rms = float(envelope.mean())
        angle_issues = []
        if upper > self.c.upper_max_deg:
            angle_issues.append('upper_deviation')
        if off > self.c.off_axis_max_deg:
            angle_issues.append('off_axis')
        if min(bottom[1], end[1]) < -self.c.target_tolerance_deg or top[1] > 180:
            angle_issues.append('angle_range')
        angle_ok = not angle_issues
        full = (max(bottom[1],end[1]) <= self.c.target_tolerance_deg and
                top[1] >= self.c.target_peak_deg-self.c.target_tolerance_deg)
        row = dict(Rep=len(self.reps)+1, StartSec=bottom[0], PeakSec=top[0], EndSec=end[0],
                   StartDeg=bottom[1], PeakDeg=top[1], EndDeg=end[1], ROMDeg=rom,
                   AscentSec=ascent, DescentSec=end[0]-top[0], DurationSec=end[0]-bottom[0],
                   MeanAscentVelocityDegSec=rom/ascent, UpperMaxDeg=upper, OffAxisMaxDeg=off,
                   ROMStatus=('ANGLE_UNCERTAIN' if not angle_ok else 'FULL' if full else 'PARTIAL'),
                   Valid=quality, Reasons=';'.join(sorted(issues)), ClipFraction=clip,
                   PeakRMS=peak_rms, PeakRMSSec=peak_time, MeanWindowRMS=mean_rms, RMS=values['RMS'], MAV=values['MAV'], MNF=values['MNF'],
                   MDF=values['MDF'], Assessment='EMG_UNUSABLE', ModelLevel='', ModelScore=math.nan)
        row.update(self.trend.assess(row, angle_issues))
        if row['TrendEligible'] and self.model is not None:
            row['ModelLevel'], row['ModelScore'] = self.model.predict(row)
        return row

    def _emg(self, engine, start, end, issues):
        empty = {k: math.nan for k in ('RMS','MAV','MNF','MDF')}
        if engine.fs is None:
            issues.add('emg_missing')
            return empty, math.nan
        lo, hi = math.ceil(start*engine.fs), math.floor(end*engine.fs)
        mask = (engine.indices >= lo) & (engine.indices < hi)
        indices = engine.indices[mask]
        if hi-lo < 8 or len(indices) != hi-lo or (len(indices) and (indices[0] != lo or indices[-1] != hi-1)):
            issues.add('emg_missing_or_gap')
            return empty, math.nan
        if engine.quality['SampleRateMismatch']:
            issues.add('emg_rate_mismatch')
        raw, filtered = engine.raw[mask], engine.filtered[mask]
        clip = float(np.mean((raw <= engine.c.ClipMarginCounts) | (raw >= 4095-engine.c.ClipMarginCounts)))
        if clip > 0:
            issues.add('emg_clipping')
        if len(filtered) < math.ceil(engine.fs*engine.c.WelchSegmentSec):
            issues.add('emg_window_short')
            return empty, clip
        v, _, _ = features(filtered, engine.fs, engine.c)
        if not all(math.isfinite(v[k]) and v[k] > 0 for k in empty):
            issues.add('emg_features_invalid')
        return v, clip

    def finish(self, engine):
        if self.phase == 'falling' and self.last_motion is not None:
            t, angle = self.last_motion[:2]
            stable = t-self.low[0] >= self.c.bottom_hold_sec and abs(angle-self.low[1]) < 1.5
            if (stable and self.peak[1]-self.low[1] >= self.c.min_excursion_deg and
                    self.low[0]-self.peak[0] >= self.c.phase_min_sec):
                self.pending.append((self.anchor,self.peak,self.low,self.upper_max,
                                     self.off_axis,set(self.motion_issues)))
                self.phase = 'bottom'
        return self.evaluate_ready(engine, force=True)

    def summary(self):
        first = next((r for r in self.reps if r['Assessment'] == 'COMBINED_EMG_TREND'), None)
        return dict(trend_eligible_reps=sum(r['TrendEligible'] for r in self.reps),
                    first_combined_trend_rep=first['Rep'] if first else None,
                    first_combined_trend_rep_end_sec=first['EndSec'] if first else None,
                    counted_reps=len(self.reps), usable_emg_reps=sum(r['Valid'] for r in self.reps),
                    curl_config=asdict(self.c), last_motion_phase=self.phase)
