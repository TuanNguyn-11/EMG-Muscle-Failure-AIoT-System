"""Portable LightGBM multiclass model; all training labels are observer-entered."""
import json
from pathlib import Path

import numpy as np

from .research import CLASSES, FEATURES


class BorgModel:
    def __init__(self, path):
        import lightgbm as lgb
        spec = json.loads(Path(path).read_text(encoding='utf-8'))
        if (spec.get('format') != 'curl-v5-borg-1' or spec.get('features') != list(FEATURES)
                or spec.get('classes') != list(CLASSES)):
            raise ValueError('Mô hình không tương thích với đặc trưng curl v5')
        self.booster = lgb.Booster(model_str=spec['trees'])
        if self.booster.feature_name() != list(FEATURES) or self.booster.num_model_per_iteration() != len(CLASSES):
            raise ValueError('Sai kích thước mô hình')

    def predict(self, row):
        x = np.array([[row[k] for k in FEATURES]])
        if not np.isfinite(x).all():
            return '', float('nan')
        scores = self.booster.predict(x, num_threads=1)[0]
        i = int(np.argmax(scores))
        return CLASSES[i], float(scores[i])
