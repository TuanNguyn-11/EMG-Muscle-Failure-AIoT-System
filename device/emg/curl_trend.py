"""Descriptive trends across comparable ascents within a constant-load set."""
from collections import deque
import math
import numpy as np

METRICS = ('RMS', 'MAV', 'MDF', 'MNF', 'AscentSec')
LABELS = {
    'ACCUMULATING': 'Đang tích lũy pha nâng tương đồng',
    'EMG_UNUSABLE': 'EMG chưa đủ chất lượng',
    'ANGLE_UNCERTAIN': 'Góc chưa tin cậy để so sánh',
    'COMBINED_EMG_TREND': 'Xu hướng EMG phù hợp với mỏi cơ (thử nghiệm)',
    'SPECTRAL_SHIFT': 'MDF giảm, RMS chưa tăng rõ',
    'AMPLITUDE_RISE': 'RMS tăng, chưa thấy MDF giảm rõ',
    'NO_CLEAR_TREND': 'Chưa thấy xu hướng EMG rõ',
}
REASONS = {
    'upper_deviation': 'bắp tay lệch quá giới hạn',
    'off_axis': 'chuyển động lệch trục gập',
    'angle_range': 'góc vượt khoảng đánh giá',
    'emg_below_floor': 'biên độ EMG thấp',
    'emg_window_short': 'pha nâng quá ngắn để tính phổ',
    'emg_missing_or_gap': 'thiếu mẫu EMG',
    'emg_packet_gap': 'gián đoạn gói EMG',
    'emg_rate_mismatch': 'sai tần số lấy mẫu',
    'emg_clipping': 'EMG chạm biên ADC',
    'emg_features_invalid': 'đặc trưng EMG không hợp lệ',
    'emg_missing': 'thiếu EMG',
    'emg_or_unknown_crc': 'gói dữ liệu lỗi CRC',
}


class CurlTrend:
    def __init__(self, config):
        self.config = config
        self.history = deque(maxlen=config.trend_window_reps)

    def clear(self):
        self.history.clear()

    def assess(self, row, angle_issues):
        c = self.config
        reasons = [v for v in row['Reasons'].split(';') if v] + angle_issues
        result = dict(TrendEligible=not reasons, TrendReasons=';'.join(reasons),
                      ComparedReps='', Assessment='', Evidence='')
        result.update({key+'ChangePct': math.nan for key in METRICS})
        if reasons:
            result['Assessment'] = 'ANGLE_UNCERTAIN' if row['Valid'] else 'EMG_UNUSABLE'
            result['Evidence'] = ', '.join(REASONS.get(k, k) for k in reasons)
            self.clear()
            return result

        self.history.append(row)
        comparable = [r for r in self.history if r['ROMStatus'] == row['ROMStatus']
                      and abs(r['ROMDeg'] - row['ROMDeg']) <= c.trend_match_deg
                      and abs(r['StartDeg'] - row['StartDeg']) <= c.trend_match_deg]
        result['ComparedReps'] = ','.join(str(r['Rep']) for r in comparable)
        if len(comparable) < c.trend_min_reps:
            result.update(Assessment='ACCUMULATING',
                          Evidence=f'{len(comparable)}/{c.trend_min_reps} pha nâng tương đồng')
            return result

        x = np.array([r['Rep'] for r in comparable])
        for key in METRICS:
            y = np.array([r[key] for r in comparable])
            slope = np.polyfit(x, y, 1)[0]
            result[key+'ChangePct'] = float(100 * slope * (x[-1] - x[0]) / y.mean())
        amp = result['RMSChangePct'] >= c.trend_rms_rise_pct
        spectral = result['MDFChangePct'] <= -c.trend_mdf_drop_pct
        result['Assessment'] = ('COMBINED_EMG_TREND' if amp and spectral else
                                'SPECTRAL_SHIFT' if spectral else
                                'AMPLITUDE_RISE' if amp else 'NO_CLEAR_TREND')
        result['Evidence'] = '  |  '.join(
            f"{label} {result[key+'ChangePct']:+.1f}%"
            for key, label in zip(METRICS, ('RMS','MAV','MDF','MNF','Thời gian nâng')))
        return result
