import math
import numpy as np
from scipy import signal, integrate


def matlab_round(x):
    return int(math.floor(x+.5))  # all sample-count inputs are nonnegative


class StreamingFilter:
    """Zero initial state, fixed ADC midpoint, causal SOS; reset after data gaps."""
    def __init__(self, fs, c):
        if not 0 < c.BandHz[0] < c.BandHz[1] < fs/2:
            raise ValueError("Band must lie below Nyquist")
        z, p, k = signal.butter(2, c.BandHz, btype="bandpass", fs=fs, output="zpk")
        self.sos = signal.zpk2sos(z, p, k)
        if c.NotchEnabled:
            b, a = signal.iirnotch(c.NotchHz, c.NotchQ, fs=fs)
            self.sos = np.vstack((self.sos, np.r_[b, a]))
        self.reset()

    def reset(self):
        self.zi = np.zeros((len(self.sos), 2))

    def process(self, raw):
        y, self.zi = signal.sosfilt(self.sos, np.asarray(raw, dtype=float)-2048., zi=self.zi)
        return y


def features(x, fs, c):
    """Port of emg_features.m: population moments, PSD density, linear band area."""
    x = np.asarray(x, dtype=float)
    if x.ndim != 1 or len(x) < 8 or not np.all(np.isfinite(x)):
        raise ValueError("Feature input must be finite 1-D with >=8 samples")
    mu = np.mean(x)
    d = x-mu
    variance = np.mean(d*d)
    sd = np.sqrt(variance)
    v = dict(MAV=float(np.mean(np.abs(x))), RMS=float(np.sqrt(np.mean(x*x))),
             Skewness=math.nan, Kurtosis=math.nan, Minimum=float(min(x)), Maximum=float(max(x)),
             Std=float(sd), Mean=float(mu), SpectralEntropy=math.nan, MNF=math.nan, MDF=math.nan,
             PSDMinimum=math.nan, PSDMaximum=math.nan, PSDStd=math.nan,
             VAR=float(variance), WL=float(np.sum(np.abs(np.diff(x)))),
             IEMG=float(np.sum(np.abs(x))/fs), BandPower=math.nan)
    if variance > np.spacing(max(1., np.mean(x*x))):
        v.update(Skewness=float(np.mean(d**3)/sd**3), Kurtosis=float(np.mean(d**4)/variance**2))
    L = min(len(x), max(8, matlab_round(c.WelchSegmentSec*fs)))
    overlap = min(L-1, math.floor(c.WelchOverlap*L))
    # MATLAB code subtracts ONE whole-window mean. SciPy default detrends each
    # Welch segment; explicitly disable that extra operation for parity.
    f, P = signal.welch(d, fs=fs, window=signal.windows.hann(L, sym=False),
                        nperseg=L, noverlap=overlap, nfft=2**math.ceil(math.log2(L)),
                        detrend=False, return_onesided=True, scaling="density", average="mean")
    lo, hi = c.BandHz
    pb = P[(f >= lo) & (f <= hi)]
    if len(pb) < 2:
        raise ValueError("Too few spectral bins")
    v.update(PSDMinimum=float(pb.min()), PSDMaximum=float(pb.max()), PSDStd=float(pb.std()))
    fi = np.r_[lo, f[(f > lo) & (f < hi)], hi]
    psd = np.interp(fi, f, P)
    cumulative = integrate.cumulative_trapezoid(psd, fi, initial=0)
    power = cumulative[-1]
    v["BandPower"] = float(power)
    if power > np.spacing(max(1., np.mean(d*d))):
        v["MNF"] = float(integrate.trapezoid(fi*psd, fi)/power)
        j = int(np.searchsorted(cumulative, power/2))
        if j == 0:
            v["MDF"] = float(fi[0])
        else:
            width = fi[j]-fi[j-1]
            slope = (psd[j]-psd[j-1])/width
            area = power/2-cumulative[j-1]
            p0 = psd[j-1]
            if abs(slope)*width < np.spacing(max(1., p0)):
                offset = area/max(p0, np.finfo(float).tiny)
            else:
                offset = 2*area/(p0+np.sqrt(max(0., p0*p0+2*slope*area)))
            v["MDF"] = float(fi[j-1]+min(width, max(0., offset)))
        q = pb[pb > 0]/pb.sum()
        v["SpectralEntropy"] = float(-np.sum(q*np.log2(q)))
    return v, f, P
