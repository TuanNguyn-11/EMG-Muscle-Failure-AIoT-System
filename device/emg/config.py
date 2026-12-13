from dataclasses import dataclass
import math


@dataclass(frozen=True)
class SignalConfig:
    BaudRate: int = 921600
    BandHz: tuple = (20., 450.)
    NotchEnabled: bool = False
    NotchHz: float = 50.
    NotchQ: float = 35.
    WindowSec: float = .5
    HopSec: float = .1
    WelchSegmentSec: float = .25
    WelchOverlap: float = .5
    WarmupSec: float = .5
    ViewSec: float = 3.
    HistorySec: float = 60.
    AnalysisFs: float | None = None
    ClipMarginCounts: int = 5
    ClipRejectFraction: float = .01
    ExportRawCSV: bool = False
    MaxSamples: int = 12000000

    def validate(self):
        if not (0 < self.HopSec <= self.WindowSec <= .5 and self.HopSec <= .1):
            raise ValueError("V2 requires 0 < HopSec <= .1 and HopSec <= WindowSec <= .5")
        if not (0 < self.BandHz[0] < self.BandHz[1] and self.WarmupSec >= 0):
            raise ValueError("Invalid band / warmup")
        if not (0 <= self.WelchOverlap < 1 and self.WelchSegmentSec > 0):
            raise ValueError("Invalid Welch settings")
        if self.AnalysisFs is not None and (not math.isfinite(self.AnalysisFs) or self.AnalysisFs <= 2*self.BandHz[1]):
            raise ValueError("AnalysisFs must exceed twice the upper band")
        if self.MaxSamples < 1 or self.ViewSec <= 0 or self.HistorySec <= 0:
            raise ValueError("Invalid sample limit / view / history")


@dataclass(frozen=True)
class FatigueConfig:
    Version: str = "2.0.0"
    StartSec: float = math.nan
    FeatureWindowSec: float = .5
    HopSec: float = .1
    RestLookbackSec: float = 4.
    RestMinSec: float = 2.
    RestMaxRobustCV: float = .35
    MinRMSCounts: float = 20.
    OnNoiseRatio: float = 3.
    OffNoiseRatio: float = 2.
    OnPeakFraction: float = .5
    OffPeakFraction: float = .4
    NoiseMADMultiplier: float = 6.
    OnConfirmSec: float = .15
    OffConfirmSec: float = .25
    MinBurstSec: float = .6
    MaxBurstSec: float = 8.
    MinCoreWindows: int = 3
    CoreFraction: float = .6
    CorePeakFraction: float = .6
    BaselineReps: int = 5
    BaselineMaxSec: float = 30.
    MaxBaselineFrequencyCV: float = .12
    MaxBaselineDurationCV: float = .35
    MinDropFraction: float = .05
    NoiseMultiplier: float = 3.
    MaxAllowedDropThreshold: float = .30
    ConfirmReps: int = 3
    MaxDurationChange: float = .45
    MaxAmplitudeRatio: float = 3.
    MaxRestBetweenRepsSec: float = 12.
    MaxClipFraction: float = 0.
    MaxLinePowerFraction: float = .35
