import csv
from dataclasses import asdict
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import uuid
import numpy as np


def json_safe(x):
    if isinstance(x, dict):
        return {k: json_safe(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [json_safe(v) for v in x]
    if isinstance(x, np.ndarray):
        return json_safe(x.tolist())
    if isinstance(x, np.generic):
        return json_safe(x.item())
    if isinstance(x, float) and not math.isfinite(x):
        return None
    return x


class Recording:
    """Write progressively; raw bytes survive an interrupted processing run."""
    def __init__(self, root, mode, source, c, d):
        name = datetime.now().strftime("%Y%m%d_%H%M%S")+"_"+mode+"_"+uuid.uuid4().hex[:6]
        self.folder = Path(root).resolve()/name
        self.folder.mkdir(parents=True, exist_ok=False)
        self.files = []
        self.writers = {}
        self.raw_file = self.open("capture.bin", "wb")
        self.meta = dict(software="EMG + IMU Python 2.0.0", mode=mode, source=str(source),
                         created_utc=datetime.now(timezone.utc).isoformat(),
                         signal_config=asdict(c), fatigue_config=asdict(d),
                         amplitude_units="ADC counts (not mV)",
                         time_reference="SampleIndex / AnalysisFs; DeviceReadUs is task read time",
                         imu_time_reference="(DeviceReadUs - OriginUs)/1e6; FIFO read time, not hardware sample aperture; origin immediately before ADC start",
                         imu_units="DMP accel/gyro int16 counts; quaternion wxyz; Euler ZYX degrees in sensor coordinates",
                         display="Full-session min/max overview; capture.bin retains every received EMG and IMU packet",
                         status="recording")
        self.write_json("session.json", self.meta)

    def open(self, name, mode):
        f = (self.folder/name).open(mode, **({} if "b" in mode else dict(encoding="utf-8", newline="")))
        self.files.append(f)
        return f

    def row(self, name, row):
        if name not in self.writers:
            w = csv.DictWriter(self.open(name, "w"), fieldnames=list(row))
            w.writeheader()
            self.writers[name] = w
        self.writers[name].writerow(row)

    def event(self, kind, timestamp, elapsed, **extra):
        self.row("events.csv", dict(Type=kind, TimeSec=timestamp, HostElapsedSec=elapsed,
                                   HostUTC=datetime.now(timezone.utc).isoformat(),
                                   TimeReference="sample time; host UTC is processing time",
                                   Details=json.dumps(json_safe(extra), ensure_ascii=False)))

    def write_json(self, name, data):
        path = self.folder/name
        tmp = path.with_suffix(path.suffix+".tmp")
        tmp.write_text(json.dumps(json_safe(data), ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
        tmp.replace(path)

    def flush(self):
        for f in self.files:
            f.flush()

    def finish(self, summary):
        self.meta.update(summary)
        self.meta["ended_utc"] = datetime.now(timezone.utc).isoformat()
        try:
            self.flush()
            self.write_json("session.json", self.meta)
        finally:
            for f in self.files:
                f.close()

    def close(self):
        for f in self.files:
            if not f.closed:
                f.close()
