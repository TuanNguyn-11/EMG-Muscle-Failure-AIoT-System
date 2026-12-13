"""Causal port of emg_fatigue_{init,start,step}.m, research detector v2.

EMG bursts are proxies, not measured exercise repetitions. No trained AI.
"""
import math
import numpy as np
from .config import FatigueConfig

NAN = math.nan


class FatigueDetector:
    def __init__(self, config=None):
        self.d = config or FatigueConfig()
        self.Started = False
        self.SetStartSec = self.LastTimeSec = NAN
        self.RestHistory = []
        self.NoiseRMS = self.OnThreshold = self.OffThreshold = NAN
        self.State = "WAIT_START"
        self.Reason = "Relax for 5 s, then press B / Start set"
        self.Segment = []
        self.InBurst = False
        self.OnSince = self.OffSince = NAN
        self.NeedsRest = False
        self.RestSince = self.RearmThreshold = NAN
        self.Baseline = []
        self.Reference = np.full(4, NAN)
        self.ReferenceDuration = NAN
        self.Threshold = np.full(2, NAN)
        self.BaselineCV = np.full(2, NAN)
        self.BaselineDurationCV = NAN
        self.BaselineReady = self.CalibrationFailed = False
        self.RepCount = self.AcceptedCount = self.Streak = 0
        self.CandidateStartSec = self.FirstEvidenceSec = self.FirstAlarmSec = NAN
        self.LastBurstEndSec = self.LastActivitySec = self.LastPeakRMS = NAN
        self.LastRep = None
        self.Reps = []

    def start(self, t):
        """Reset detector, estimate rest only from data at or before marker."""
        d = self.d
        old_history, old_time = self.RestHistory, self.LastTimeSec
        self.__init__(d)
        self.Started = True
        self.SetStartSec = t
        self.LastTimeSec = old_time
        h = np.asarray([row for row in old_history if t-d.RestLookbackSec <= row[0] <= t], dtype=float).reshape(-1, 2)
        if len(h) < math.ceil(d.RestMinSec/d.HopSec) or h[-1, 0]-h[0, 0] < d.RestMinSec or np.any(np.diff(h[:, 0]) > 1.6*d.HopSec):
            self.CalibrationFailed = True
            self.State = "CALIBRATION_FAILED"
            self.Reason = "Need >=2 s of continuous quiet valid data before B; relax and retry"
            return
        m = np.median(h[:, 1])
        sigma = 1.4826*np.median(np.abs(h[:, 1]-m))
        if m <= 0 or sigma/m > d.RestMaxRobustCV:
            self.CalibrationFailed = True
            self.State = "CALIBRATION_FAILED"
            self.Reason = "Pre-set rest unstable; relax and press B again"
            return
        self.NoiseRMS = m
        self.OnThreshold = max(d.MinRMSCounts, d.OnNoiseRatio*m, m+d.NoiseMADMultiplier*sigma)
        self.OffThreshold = min(max(.7*d.MinRMSCounts, d.OffNoiseRatio*m), .8*self.OnThreshold)
        self.RearmThreshold = self.OffThreshold
        self.State = "CALIBRATING"
        self.Reason = "Collecting first complete active bursts"

    def clear_segment(self):
        self.Segment = []
        self.InBurst = False
        self.OnSince = self.OffSince = self.RestSince = NAN

    def step(self, v):
        d = self.d
        t = v["TimeSec"]
        if not math.isfinite(t) or (math.isfinite(self.LastTimeSec) and t <= self.LastTimeSec):
            raise ValueError("Feature times must be finite and strictly increasing")
        gap = math.isfinite(self.LastTimeSec) and t-self.LastTimeSec > 1.6*d.HopSec
        values = [v[k] for k in ("MNF", "MDF", "RMS", "MAV")]
        usable = (v["Valid"] == 1 and all(math.isfinite(x) and x > 0 for x in values)
                  and math.isfinite(v["ClipFraction"]) and 0 <= v["ClipFraction"] <= d.MaxClipFraction)
        line_checked = "LinePowerFraction" in v
        if line_checked:
            usable = usable and math.isfinite(v["LinePowerFraction"]) and 0 <= v["LinePowerFraction"] <= d.MaxLinePowerFraction
        rep, just_detected = None, False
        if usable:
            self.RestHistory.append([t, v["RMS"]])
        self.RestHistory = [r for r in self.RestHistory if r[0] >= t-d.RestLookbackSec]
        if not self.Started and math.isfinite(d.StartSec) and t >= d.StartSec:
            self.RestHistory = [r for r in self.RestHistory if r[0] < d.StartSec]
            self.start(d.StartSec)
        self.LastTimeSec = t
        threshold = self.OnThreshold
        if math.isfinite(self.LastPeakRMS):
            threshold = max(threshold, d.OffPeakFraction*self.LastPeakRMS)
        if usable and self.Started and v["RMS"] >= threshold:
            self.LastActivitySec = t
        if not self.Started:
            self.State = "WAIT_START"
        elif self.CalibrationFailed:
            if self.State != "NEED_NEW_SET":
                self.State = "CALIBRATION_FAILED"
        elif not self.BaselineReady and t-self.SetStartSec > d.BaselineMaxSec:
            self.CalibrationFailed = True
            self.State = "CALIBRATION_FAILED"
            self.Reason = "Not enough clean early bursts within baseline time limit; start new recording"
        elif gap or not usable:
            peak = self.LastPeakRMS
            if self.Segment:
                current_peak = max(row[3] for row in self.Segment)
                peak = max(peak, current_peak) if math.isfinite(peak) else current_peak
            self.RearmThreshold = self.OffThreshold
            if math.isfinite(peak):
                self.RearmThreshold = max(self.OffThreshold, d.OffPeakFraction*peak)
            self.clear_segment()
            self.Streak = 0
            self.CandidateStartSec = NAN
            self.NeedsRest = True
            self.State = "QUALITY_BLOCKED"
            self.Reason = "Invalid feature, clipping, line noise or time gap"
        elif t < self.SetStartSec+d.FeatureWindowSec:
            self.State = "WAIT_FULL_WINDOW"
            self.Reason = "Window still overlaps pre-set rest"
        elif math.isfinite(self.LastActivitySec) and t-self.LastActivitySec > d.MaxRestBetweenRepsSec and not self.InBurst:
            self.CalibrationFailed = True
            self.State = "NEED_NEW_SET"
            self.Reason = "Long break: start a new recording and baseline"
            self.Streak = 0
        elif self.NeedsRest:
            self.State = "QUALITY_BLOCKED"
            self.Reason = "Waiting for clean low-activity trough"
            if v["RMS"] <= self.RearmThreshold:
                if not math.isfinite(self.RestSince):
                    self.RestSince = t
                if t-self.RestSince >= d.OffConfirmSec:
                    self.NeedsRest = False
                    self.RestSince = NAN
                    self.State = "REST"
            else:
                self.RestSince = NAN
        elif not self.InBurst:
            on = self.OnThreshold
            if math.isfinite(self.LastPeakRMS):
                on = max(on, d.OnPeakFraction*self.LastPeakRMS)
            if v["RMS"] >= on:
                if not math.isfinite(self.OnSince):
                    self.OnSince = t
                self.Segment.append([t, *values])
                if t-self.OnSince >= d.OnConfirmSec:
                    self.InBurst = True
            else:
                self.clear_segment()
            self.State = "ACTIVE" if self.InBurst else "REST"
        else:
            off = max(self.OffThreshold, d.OffPeakFraction*max(row[3] for row in self.Segment))
            if v["RMS"] > off:
                self.Segment.append([t, *values])
                self.OffSince = NAN
                self.State = "ACTIVE"
            else:
                if not math.isfinite(self.OffSince):
                    self.OffSince = t
                if t-self.OffSince >= d.OffConfirmSec:
                    rep, just_detected = self.close_burst(t)
                    self.clear_segment()
            if self.InBurst and self.Segment and t-self.Segment[0][0] > d.MaxBurstSec:
                self.clear_segment()
                self.NeedsRest = True
                self.Streak = 0
                self.CandidateStartSec = NAN
                self.State = "SEGMENTATION_BLOCKED"
                self.Reason = "Continuous contraction too long; EMG cannot separate reps"
        decision = dict(State=self.State, Reason=self.Reason, Usable=bool(usable),
                        LineNoiseChecked=line_checked, Active=self.InBurst, BaselineReady=self.BaselineReady,
                        BaselineCount=len(self.Baseline), BurstCount=self.RepCount, AcceptedCount=self.AcceptedCount,
                        Streak=self.Streak, JustDetected=just_detected, EverDetected=math.isfinite(self.FirstAlarmSec),
                        EvidenceSec=self.FirstEvidenceSec, AlarmSec=self.FirstAlarmSec,
                        MNFDrop=NAN, MDFDrop=NAN, RMSRatio=NAN, MAVRatio=NAN)
        if self.LastRep:
            for key in ("MNFDrop", "MDFDrop", "RMSRatio", "MAVRatio"):
                decision[key] = self.LastRep[key]
        return decision, rep

    def close_burst(self, t):
        d = self.d
        z = np.asarray(self.Segment)
        self.RepCount += 1
        duration = z[-1, 0]-z[0, 0]+d.HopSec
        r = dict(Burst=self.RepCount, StartSec=z[0, 0], EndSec=z[-1, 0], DecisionSec=t,
                 DurationSec=duration, CoreWindows=0, PeakRMS=float(max(z[:, 3])),
                 MNF=NAN, MDF=NAN, RMS=NAN, MAV=NAN, Accepted=False, Reason="", Role="REJECTED",
                 MNFDrop=NAN, MDFDrop=NAN, RMSRatio=NAN, MAVRatio=NAN, MNFThreshold=NAN,
                 MDFThreshold=NAN, AmplitudeSupport=False, Candidate=False, Streak=0, State="REJECTED")
        self.LastBurstEndSec = z[-1, 0]
        trim = (1-d.CoreFraction)*(z[-1, 0]-z[0, 0])/2
        keep = (z[:, 0] >= z[0, 0]+trim) & (z[:, 0] <= z[-1, 0]-trim) & (z[:, 3] >= d.CorePeakFraction*max(z[:, 3]))
        r["CoreWindows"] = int(sum(keep))
        if duration < d.MinBurstSec or duration > d.MaxBurstSec:
            r["Reason"] = "Burst duration outside limits"
        elif r["CoreWindows"] < d.MinCoreWindows:
            r["Reason"] = "Too few comparable active windows"
        else:
            for key, value in zip(("MNF", "MDF", "RMS", "MAV"), np.median(z[keep, 1:5], axis=0)):
                r[key] = float(value)
            r["Accepted"] = True
        if r["Accepted"] and self.BaselineReady:
            if abs(duration/self.ReferenceDuration-1) > d.MaxDurationChange:
                r.update(Accepted=False, Reason="Cadence/duration differs from reference")
            elif r["RMS"]/self.Reference[2] > d.MaxAmplitudeRatio:
                r.update(Accepted=False, Reason="Extreme amplitude change; check motion/contact")
        just_detected = False
        if not r["Accepted"]:
            self.Streak = 0
            self.CandidateStartSec = NAN
            self.State, self.Reason = "REP_REJECTED", r["Reason"]
        elif not self.BaselineReady:
            self.LastPeakRMS = r["PeakRMS"]
            self.AcceptedCount += 1
            self.Baseline.append([r["MNF"], r["MDF"], r["RMS"], r["MAV"], duration])
            r["Role"] = "BASELINE"
            self.State, self.Reason = "CALIBRATING", "Collecting baseline bursts"
            if len(self.Baseline) == d.BaselineReps:
                base = np.asarray(self.Baseline)
                ref = np.median(base, axis=0)
                spread = 1.4826*np.median(abs(base-ref), axis=0)/ref
                self.Reference, self.ReferenceDuration = ref[:4], ref[4]
                self.BaselineCV, self.BaselineDurationCV = spread[:2], spread[4]
                self.Threshold = np.maximum(d.MinDropFraction, d.NoiseMultiplier*spread[:2])
                if np.any(spread[:2] > d.MaxBaselineFrequencyCV) or spread[4] > d.MaxBaselineDurationCV or np.any(self.Threshold > d.MaxAllowedDropThreshold):
                    self.CalibrationFailed = True
                    self.State, self.Reason = "CALIBRATION_FAILED", "Baseline variable: standardize rhythm/contact"
                else:
                    self.BaselineReady = True
                    self.State, self.Reason = "MONITORING", "Baseline frozen"
        else:
            self.LastPeakRMS = r["PeakRMS"]
            self.AcceptedCount += 1
            r["Role"] = "MONITOR"
            drops = 1-np.array([r["MNF"], r["MDF"]])/self.Reference[:2]
            r.update(MNFDrop=float(drops[0]), MDFDrop=float(drops[1]),
                     RMSRatio=r["RMS"]/self.Reference[2], MAVRatio=r["MAV"]/self.Reference[3],
                     MNFThreshold=self.Threshold[0], MDFThreshold=self.Threshold[1])
            r["AmplitudeSupport"] = r["RMSRatio"] >= 1 or r["MAVRatio"] >= 1
            r["Candidate"] = bool(np.all(drops >= self.Threshold))
            if r["Candidate"]:
                if self.Streak == 0:
                    self.CandidateStartSec = r["StartSec"]
                self.Streak += 1
                self.State, self.Reason = "WATCH", "Repeated spectral shift"
                if self.Streak >= d.ConfirmReps:
                    self.State, self.Reason = "FATIGUE_SUSPECTED", "Sustained pattern across comparable EMG bursts"
                    if not math.isfinite(self.FirstAlarmSec):
                        self.FirstAlarmSec, self.FirstEvidenceSec = t, self.CandidateStartSec
                        just_detected = True
            else:
                self.Streak = 0
                self.CandidateStartSec = NAN
                self.State, self.Reason = "MONITORING", "Current burst does not satisfy spectral thresholds"
        r.update(Streak=self.Streak, State=self.State)
        self.LastRep = r
        self.Reps.append(r)
        return r, just_detected
