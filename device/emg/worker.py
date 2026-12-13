"""One worker owns serial, DSP, detector and files; UI reads bounded snapshots."""
from dataclasses import asdict
import math
from pathlib import Path
import queue
import threading
import time
import traceback
import numpy as np
from .engine import Engine
from .protocol import Decoder
from .recording import Recording
from .imu import ImuPacket, ImuHistory


class Worker(threading.Thread):
    def __init__(self, args, c, d):
        super().__init__(name="emg-acquisition", daemon=False)
        self.args, self.c, self.d = args, c, d
        self.engine = Engine(c, d)
        self.decoder = Decoder()
        self.imu = ImuHistory()
        self.lock = threading.Lock()
        self.commands = queue.Queue()
        self.stop_event = threading.Event()
        self.done = threading.Event()
        self.folder = None
        self.error = ""
        self.stop_reason = ""
        self.message = "Connecting..."
        self.started_at = time.monotonic()
        self.rec = None

    def command(self, kind):
        with self.lock:
            timestamp = self.engine.time
        self.commands.put((kind, timestamp))

    def snapshot(self):
        with self.lock:
            e = self.engine
            plot_indices, plot_raw, plot_filtered = e.trace.snapshot()
            return dict(plot_indices=plot_indices, plot_raw=plot_raw, plot_filtered=plot_filtered,
                        imu=self.imu.snapshot(), fs=e.fs, time=e.time, raw=e.raw.copy(), filtered=e.filtered.copy(),
                        indices=e.indices.copy(), latest=e.latest.copy(), features=list(e.feature_history),
                        spectra=list(e.spectra), f=e.last_f.copy(), P=e.last_p.copy(),
                        decision=e.decision.copy(), state=e.detector.State,
                        reason=e.detector.Reason, baseline=len(e.detector.Baseline),
                        quality=dict(e.quality, BadCRC=self.decoder.bad_crc, DiscardedBytes=self.decoder.discarded),
                        samples=e.samples, done=self.done.is_set(), error=self.error,
                        message=self.message, folder=str(self.folder or ""), mode=self.args.mode,
                        start_sec=e.detector.SetStartSec, alarm_sec=e.detector.FirstAlarmSec)

    def handle_commands(self):
        while True:
            try:
                kind, timestamp = self.commands.get_nowait()
            except queue.Empty:
                break
            elapsed = time.monotonic()-self.started_at
            if kind == "stop":
                self.stop_reason = "user_stop"
                self.stop_event.set()
                self.rec.event(kind, timestamp, elapsed)
            elif kind == "start":
                if self.args.mode != "live":
                    self.message = "Replay uses recorded --start-sec / events.csv; B is disabled"
                    continue
                try:
                    with self.lock:
                        ok, self.message = self.engine.start_set(timestamp)
                    self.rec.event("set_start" if ok else "set_start_rejected", timestamp, elapsed, reason=self.message)
                except ValueError as ex:
                    self.message = str(ex)
                    self.rec.event("set_start_rejected", timestamp, elapsed, reason=str(ex))
            elif kind == "mark" and math.isfinite(timestamp):
                self.rec.event("felt_fatigue", timestamp, elapsed, label_source="user; never used by detector")
                self.message = f"Subjective marker saved at {timestamp:.3f} s"

    def run(self):
        source = None
        serial_port = None
        last_flush = last_valid = time.monotonic()
        next_replay = time.monotonic()
        try:
            self.rec = Recording(self.args.output, self.args.mode, self.args.port if self.args.mode == "live" else self.args.file, self.c, self.d)
            self.folder = self.rec.folder
            print(f"Recording: {self.folder}", flush=True)
            if self.args.mode == "live":
                import serial
                serial_port = serial.Serial(port=None, baudrate=self.c.BaudRate, timeout=.05, write_timeout=1)
                serial_port.dtr = False
                serial_port.rts = False
                serial_port.port = self.args.port
                serial_port.open()
                if self.stop_event.wait(2):
                    return
                serial_port.write(b"X")
                self.stop_event.wait(.1)
                serial_port.reset_input_buffer()
                serial_port.write(b"S")
                source = serial_port
            else:
                source = Path(self.args.file).open("rb")
            last_valid = time.monotonic()
            self.message = "Waiting for device / MPU calibration: keep sensors still. After data starts, relax 5 s before B."
            last_report = -1e9
            while not self.stop_event.is_set():
                self.handle_commands()
                if self.stop_event.is_set():
                    break
                if serial_port is not None:
                    chunk = source.read(min(65536, max(1, source.in_waiting)))
                else:
                    chunk = source.read(1044)
                    if not chunk:
                        self.stop_reason = "end_of_file"
                        break
                if chunk:
                    # Persist ALL incoming bytes, even a corrupt/fault packet.
                    if self.rec.raw_file.write(chunk) != len(chunk):
                        raise OSError("Short binary write; check disk space")
                    with self.lock:
                        packets = self.decoder.feed(chunk)
                    for p in packets:
                        if isinstance(p, ImuPacket):
                            with self.lock:
                                if self.engine.session is not None and p.session != self.engine.session:
                                    raise ValueError("EMG/IMU session mismatch")
                                row = self.imu.accept(p)
                            self.rec.row("imu.csv", row)
                            continue
                        if self.imu.session is not None and p.session != self.imu.session:
                            raise ValueError("EMG/IMU session mismatch")
                        last_valid = time.monotonic()
                        elapsed = last_valid-self.started_at
                        self.rec.row("packets.csv", dict(FirstSample=p.first, Count=len(p.raw), DeviceReadUs=p.read_us,
                                     FsEstimateHz=p.fs_estimate, ADCOverflow=p.overflow, Session=p.session,
                                     HostElapsedSec=elapsed, Flags=p.flags, NominalFs=p.fs, GPIO=p.gpio, Bits=p.bits))
                        with self.lock:
                            was_started = self.engine.detector.Started
                            rows = self.engine.accept(p)
                            if self.engine.samples == len(p.raw):
                                self.message = "Receiving EMG + IMU; relax 5 s before B. Check both IMU valid counters."
                            current_time = self.engine.time
                        if not was_started and self.engine.detector.Started:
                            self.rec.event("set_start", self.d.StartSec, elapsed, origin="replay/CLI")
                        for v, decision, rep in rows:
                            self.rec.row("features.csv", v)
                            if rep:
                                self.rec.row("bursts.csv", rep)
                            if decision["JustDetected"]:
                                self.rec.event("emg_candidate_start", decision["EvidenceSec"], elapsed)
                                self.rec.event("emg_alarm_v2", decision["AlarmSec"], elapsed)
                        if self.c.ExportRawCSV and len(p.raw):
                            for i, raw in enumerate(p.raw):
                                self.rec.row("raw.csv", dict(SampleIndex=p.first+i, TimeSec=(p.first+i)/self.engine.fs, RawADC=int(raw), FilteredADC=float(self.engine.filtered[-len(p.raw)+i])))
                        if math.isfinite(current_time) and current_time >= self.args.duration:
                            self.stop_reason = "duration_limit"
                            self.stop_event.set()
                            break
                        if serial_port is None and self.args.speed > 0 and len(p.raw):
                            next_replay += len(p.raw)/self.engine.fs/self.args.speed
                            self.stop_event.wait(max(0, next_replay-time.monotonic()))
                if serial_port is not None and time.monotonic()-last_valid > (60 if self.engine.samples == 0 else 5):
                    raise TimeoutError("No valid EMG packets within startup timeout (60 s) / streaming timeout (5 s). Check firmware, COM, cable; keep MPU still during startup")
                now = time.monotonic()
                if now-last_flush >= 1:
                    self.rec.flush()
                    last_flush = now
                if now-last_report >= 1:
                    print(f"t={self.engine.time:.2f}s | {self.engine.detector.State} | samples={self.engine.samples} | CRC={self.decoder.bad_crc}", flush=True)
                    last_report = now
            self.handle_commands()
        except Exception as ex:
            self.error = f"{type(ex).__name__}: {ex}"
            self.stop_reason = "error"
            print(self.error, flush=True)
            if self.folder:
                (self.folder/"error.txt").write_text(traceback.format_exc(), encoding="utf-8")
        finally:
            # Stop acquisition before flushing/finalizing files; release COM on all paths.
            if serial_port is not None:
                try:
                    if serial_port.is_open:
                        serial_port.write(b"X")
                except Exception:
                    pass
            try:
                if source is not None:
                    source.close()
                elif serial_port is not None:
                    serial_port.close()
            except Exception as ex:
                self.error = self.error or f"Close error: {ex}"
            if self.decoder.truncated:
                print("Warning: incomplete final MWV2 frame; tail was saved but not analyzed", flush=True)
            e = self.engine
            summary = dict(imu_received=[len(r) for r in self.imu.rows], imu_valid=self.imu.valid,
                           imu_sequence_missing=self.imu.missing, imu_fifo_discarded=self.imu.discarded,
                           imu_origin_us=self.imu.origin_us, status="error" if self.error else "completed", stop_reason=self.stop_reason or "stopped",
                           error=self.error, samples=e.samples, analysis_fs=e.fs, nominal_fs=e.nominal_fs,
                           device_session=e.session, duration_sample_time_sec=e.time,
                           quality=dict(e.quality, BadCRC=self.decoder.bad_crc,
                                        DiscardedBytes=self.decoder.discarded, TrailingBytes=len(self.decoder.buffer),
                                        TruncatedFrame=self.decoder.truncated),
                           incomplete_burst_discarded=bool(e.detector.InBurst or e.detector.Segment),
                           set_start_sec=e.detector.SetStartSec,
                           first_evidence_sec=e.detector.FirstEvidenceSec, first_alarm_sec=e.detector.FirstAlarmSec,
                           baseline_ready=e.detector.BaselineReady,
                           baseline_reference=e.detector.Reference, thresholds=e.detector.Threshold,
                           burst_count=e.detector.RepCount, signal_config=asdict(self.c), fatigue_config=asdict(self.d))
            try:
                if self.rec:
                    self.rec.event("recording_end", e.time, time.monotonic()-self.started_at, reason=self.stop_reason, error=self.error)
                    self.rec.finish(summary)
            except Exception as ex:
                self.error = self.error or f"Save error: {ex}"
                print(self.error, flush=True)
            finally:
                if self.rec:
                    self.rec.close()
            self.message = "Stopped; files saved" if not self.error else self.error
            self.done.set()
