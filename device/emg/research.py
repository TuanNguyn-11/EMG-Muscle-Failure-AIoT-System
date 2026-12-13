"""Causal per-curl decisions and retrospective two-line RMS analysis."""
import math

import numpy as np

EMG = ('PeakRMS','RMS','MAV','MNF','MDF')
GEOMETRY = ('ROMDeg','UpperMaxDeg','OffAxisMaxDeg')
TIMING = ('AscentSec','DescentSec','MeanAscentVelocityDegSec')
FEATURES = EMG + GEOMETRY + TIMING
CLASSES = ('LOW','MODERATE','HIGH')


class RmsProfile:
    """One filtered energy value per ADC frame, independent of serial chunk size."""
    def __init__(self):
        self.frames = []

    def add(self, packet, engine):
        n = len(packet.raw)
        if not n:
            return
        x = engine.filtered[-n:]
        margin = engine.c.ClipMarginCounts
        good = not (engine.quality['SampleRateMismatch'] or
                    np.any((packet.raw <= margin) | (packet.raw >= 4095-margin)))
        self.frames.append((packet.first, packet.first+n, float(np.dot(x, x)), good))

    def fit(self, reps, fs):
        # Avoid joining separated valid segments across rejected repetitions.
        runs = []
        group = []
        for row in reps:
            if row['Valid']:
                group.append(row)
            elif group:
                runs.append(group)
                group = []
        if group:
            runs.append(group)
        if not runs or not fs:
            return {'status': 'no_valid_reps'}
        run = max(runs, key=len)
        if len(run) < 3:
            return {'status': 'short_valid_run'}
        lo, hi = run[0]['StartSec'] * fs, run[-1]['EndSec'] * fs
        a = np.array([f for f in self.frames if lo <= f[0] and f[1] <= hi])
        if len(a) < 51:
            return {'status': 'insufficient_frames'}
        if not a[:, 3].all() or np.any(a[1:, 0] != a[:-1, 1]):
            return {'status': 'bad_emg'}
        edges = np.r_[a[:, 0], a[-1, 1]]
        # Adaptive windows spanning two hops, snapped to actual frame boundaries.
        boundaries = np.searchsorted(edges, np.linspace(edges[0], edges[-1], 52))
        left, right = boundaries[:-2], boundaries[2:]
        count = edges[right] - edges[left]
        if np.any(count <= 0):
            return {'status': 'insufficient_frames'}
        energy = np.r_[0., np.cumsum(a[:, 2])]
        y = np.sqrt((energy[right] - energy[left]) / count)
        t = (edges[right] + edges[left]) / (2 * fs)
        result = xu_intersection(t, y)
        result.update(rep_range=[run[0]['Rep'], run[-1]['Rep']], time_sec=t, rms_counts=y)
        return result


def xu_intersection(t, y):
    """Fit each split with >=5 RMS windows on each side; retain max slope product."""
    candidates = []
    for i in range(5, len(t)-4):
        a, b = np.polyfit(t[:i], y[:i], 1)
        c, d = np.polyfit(t[i:], y[i:], 1)
        candidates.append((a*c, i, a, b, c, d))
    if not candidates:
        return {'status': 'insufficient_windows'}
    _, i, a, b, c, d = max(candidates, key=lambda x: x[0])
    result = dict(split_sec=float(t[i]), slopes=[a, c], intersection_sec=None)
    if np.isclose(a, c, rtol=1e-6, atol=1e-9):
        return dict(result, status='parallel_lines')
    intersection = (d-b)/(a-c)
    if not math.isfinite(intersection) or not t[0] <= intersection <= t[-1]:
        return dict(result, status='outside_observed_interval')
    return dict(result, status='retrospective_candidate', intersection_sec=float(intersection))
