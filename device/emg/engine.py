"""Packet -> causal filtering -> feature windows -> detector. No I/O or GUI."""
from collections import deque
from dataclasses import replace
import math
import numpy as np
from .config import SignalConfig, FatigueConfig
from .dsp import StreamingFilter, features, matlab_round
from .fatigue import FatigueDetector
from .history import SessionTrace


class Engine:
    def __init__(self, config=None, fatigue_config=None):
        self.c = config or SignalConfig()
        self.c.validate()
        self.d = replace(fatigue_config or FatigueConfig(), FeatureWindowSec=self.c.WindowSec, HopSec=self.c.HopSec)
        self.detector = FatigueDetector(self.d)
        self.fs = self.nominal_fs = self.session = None
        self.next_expected = self.samples = 0
        self.last_estimate = math.nan
        self.quality = dict(MissingSamples=0, GapEvents=0, SampleRateMismatch=False)
        self.raw = np.empty(0, dtype=np.uint16)
        self.filtered = np.empty(0)
        self.indices = np.empty(0, dtype=np.int64)
        self.feature_history = deque(maxlen=math.ceil(self.c.HistorySec/self.c.HopSec)+2)
        self.spectra = deque(maxlen=self.feature_history.maxlen)
        self.trace = SessionTrace()
        self.last_f = self.last_p = np.empty(0)
        self.latest = {}
        self.decision = {}

    @property
    def time(self):
        return float(self.indices[-1]/self.fs) if len(self.indices) else math.nan

    def start_set(self, timestamp=None):
        if self.detector.Started:
            raise ValueError("One set per recording; stop and start a new recording")
        if timestamp is None:
            timestamp = self.time
        if not math.isfinite(timestamp):
            raise ValueError("Wait for valid EMG samples before B")
        self.detector.start(timestamp)
        if self.detector.CalibrationFailed:
            self.detector.Started = False  # manual retry, as MATLAB live runner
            return False, self.detector.Reason
        return True, self.detector.Reason

    def accept(self, p):
        if p.flags or p.overflow:
            raise ValueError(f"ADC fault: flags={p.flags}, overflow={p.overflow}; capture stopped")
        if not len(p.raw):
            return []
        if np.any(p.raw > 4095):
            raise ValueError("Invalid 12-bit ADC values")
        first_packet = self.fs is None
        if first_packet:
            self.nominal_fs, self.session = p.fs, p.session
            self.fs = self.c.AnalysisFs or p.fs
            self.filter = StreamingFilter(self.fs, self.c)
            self.win = matlab_round(self.c.WindowSec*self.fs)
            self.hop = max(1, matlab_round(self.c.HopSec*self.fs))
            self.warm = matlab_round(self.c.WarmupSec*self.fs)
            self.next_end = self.warm+self.win-1
        elif p.fs != self.nominal_fs or p.session != self.session:
            raise ValueError("Device restarted / changed sample rate; start a new recording")
        if p.first < self.next_expected:
            raise ValueError("Duplicate / out-of-order packet or sample counter wrapped")
        if p.first != self.next_expected:
            self.quality["MissingSamples"] += p.first-self.next_expected
            self.quality["GapEvents"] += 1
            self.filter.reset()
            self.raw, self.filtered, self.indices = self.raw[:0], self.filtered[:0], self.indices[:0]
            self.next_end = p.first+self.warm+self.win-1
        if self.samples+len(p.raw) > self.c.MaxSamples:
            raise ValueError("MaxSamples reached; partial recording saved")
        y = self.filter.process(p.raw)
        self.trace.add(p.first, p.raw, y)
        self.raw = np.r_[self.raw, p.raw]
        self.filtered = np.r_[self.filtered, y]
        self.indices = np.r_[self.indices, np.arange(p.first, p.first+len(p.raw), dtype=np.int64)]
        self.samples += len(p.raw)
        self.next_expected = p.first+len(p.raw)
        if p.fs_estimate > 0:
            self.last_estimate = p.fs_estimate
        if math.isfinite(self.last_estimate):
            self.quality["SampleRateMismatch"] = abs(self.last_estimate/self.fs-1) > .01
        output = []
        while self.indices[-1] >= self.next_end:
            end = self.next_end-int(self.indices[0])+1
            start = end-self.win
            x = self.filtered[start:end]
            v, f, P = features(x, self.fs, self.c)
            raw = self.raw[start:end]
            clip = np.mean((raw <= self.c.ClipMarginCounts) | (raw >= 4095-self.c.ClipMarginCounts))
            band = (f >= self.c.BandHz[0]) & (f <= self.c.BandHz[1])
            line = (f >= 47) & (f <= 53)
            v.update(TimeSec=self.next_end/self.fs,
                     WindowCenterSec=(self.next_end-(self.win-1)/2)/self.fs,
                     ClipFraction=float(clip),
                     Valid=bool(clip < self.c.ClipRejectFraction and math.isfinite(v["MNF"]) and not self.quality["SampleRateMismatch"]),
                     FsEstimateHz=self.last_estimate,
                     LinePowerFraction=float(P[line].sum()/max(P[band].sum(), np.finfo(float).tiny)))
            decision, rep = self.detector.step(v)
            v.update(FatigueState=decision["State"], FatigueUsable=decision["Usable"],
                     BaselineReady=decision["BaselineReady"], EMGBurstCount=decision["BurstCount"],
                     CandidateStreak=decision["Streak"], MNFDrop=decision["MNFDrop"], MDFDrop=decision["MDFDrop"],
                     RMSRatio=decision["RMSRatio"], MAVRatio=decision["MAVRatio"], EverDetected=decision["EverDetected"])
            self.latest, self.decision = v, decision
            self.last_f, self.last_p = f, P
            self.feature_history.append(v.copy())
            self.spectra.append(10*np.log10(np.maximum(P[band], np.finfo(float).tiny)))
            output.append((v, decision, rep))
            self.next_end += self.hop
        keep = math.ceil(max(self.c.ViewSec, self.c.WindowSec)*self.fs)+500
        self.raw, self.filtered, self.indices = self.raw[-keep:], self.filtered[-keep:], self.indices[-keep:]
        return output
