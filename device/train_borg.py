"""Fit LightGBM from explicit human CR10 ratings; evaluate with held-out people."""
import argparse
import csv
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

import lightgbm as lgb
import numpy as np
from sklearn.metrics import confusion_matrix
from sklearn.model_selection import LeaveOneGroupOut

from emg.research import CLASSES, EMG, FEATURES, GEOMETRY


def load_sessions(root):
    x, y, groups, sessions = [], [], [], []
    for path in sorted(root.glob('*/session.json')):
        meta = json.loads(path.read_text(encoding='utf-8'))
        ratings = path.with_name('borg.csv')
        if meta.get('software') not in ('EMG Curl System 5', 'EMG Curl System 6', 'EMG Curl System 7', 'EMG Curl System 8') or meta.get('mode') != 'live' or not ratings.exists():
            continue
        if meta.get('status') != 'completed' or not meta.get('subject_id'):
            continue
        with ratings.open(encoding='utf-8-sig', newline='') as f:
            labels = {}
            for r in csv.DictReader(f):
                value = float(r['CR10'])
                if not 0 <= value <= 10:
                    raise ValueError(f'{ratings}: CR10 ngoài 0–10')
                labels[int(r['Rep'])] = value  # Later correction supersedes earlier entry.
        used = 0
        with path.with_name('reps.csv').open(encoding='utf-8-sig', newline='') as f:
            for row in csv.DictReader(f):
                rep = int(row['Rep'])
                if row['Valid'] != 'True' or rep not in labels:
                    continue
                if row.get('ROMStatus') == 'ANGLE_UNCERTAIN' or row.get('TrendEligible') == 'False':
                    continue
                vector = [float(row[k]) for k in FEATURES]
                if not np.isfinite(vector).all():
                    continue
                score = labels[rep]
                y.append(0 if score < 4 else 1 if score < 7 else 2)
                x.append(vector)
                groups.append(meta['subject_id'])
                used += 1
        if used:
            sessions.append(path.parent.name)
    if len(set(groups)) < 2 or len(set(y)) < 3:
        raise ValueError('Cần phiên live đã chấm Borg của nhiều người và đủ ba mức thấp/vừa/cao.')
    return np.array(x), np.array(y), np.array(groups), sessions


def fit(x, y, names):
    ds = lgb.Dataset(x, label=y, feature_name=list(names))
    return lgb.train(dict(objective='multiclass', num_class=3, learning_rate=.06,
                          num_leaves=7, min_data_in_leaf=4, num_threads=1,
                          verbosity=-1, deterministic=True, force_col_wise=True, seed=7),
                     ds, num_boost_round=60)


def metrics(y, pred):
    matrix = confusion_matrix(y, pred, labels=[0,1,2])
    tp = matrix.diagonal()
    f1 = 2*tp / np.maximum(matrix.sum(0)+matrix.sum(1), 1)
    return dict(accuracy=float(tp.sum()/len(y)), macro_f1=float(f1.mean()),
                recall_by_class=(tp / np.maximum(matrix.sum(1), 1)).tolist(),
                confusion_true_by_pred=matrix.tolist())


def train(root, output):
    x, y, groups, sessions = load_sessions(root)
    results = {}
    for name, cols in [('emg', EMG), ('emg_geometry', EMG+GEOMETRY),
                       ('ascent_added', EMG+GEOMETRY+('AscentSec',)), ('full', FEATURES)]:
        xx = x[:, [FEATURES.index(k) for k in cols]]
        pred = np.empty_like(y)
        for tr, te in LeaveOneGroupOut().split(xx, y, groups):
            if len(set(y[tr])) != 3:
                raise ValueError('Mỗi lượt giữ một người ngoài huấn luyện phải còn đủ ba mức Borg.')
            fold = fit(xx[tr], y[tr], cols)
            pred[te] = fold.predict(xx[te], num_threads=1).argmax(axis=1)
        results[name] = metrics(y, pred)
    model = fit(x, y, FEATURES)
    if model.num_trees() <= 3:
        raise ValueError('Dữ liệu chưa tạo được cây có khả năng phân tách. Cần thêm phiên có nhãn.')
    spec = dict(format='curl-v5-borg-1', features=FEATURES, classes=CLASSES,
                label='CR10: [0,4), [4,7), [7,10]', validation='leave-one-person-out',
                people=len(set(groups)), sessions=sessions, rated_reps=len(y), metrics=results,
                trees=model.model_to_string())
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile('w', dir=output.parent, encoding='utf-8', delete=False) as f:
        json.dump(spec, f, ensure_ascii=False, indent=2)
    os.replace(f.name, output)
    print(json.dumps(results, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('recordings', type=Path)
    parser.add_argument('--output', type=Path, default=Path('borg_model.json'))
    args = parser.parse_args()
    try:
        train(args.recordings, args.output)
    except (ValueError, OSError) as exc:
        parser.exit(2, f'{exc}\n')
