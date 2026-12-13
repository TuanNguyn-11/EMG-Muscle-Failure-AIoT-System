"""Wire-identical to include/emg_protocol.h and MATLAB emg_decode.m.

read_us is task read time, NOT the aperture time of a sample.
"""
from dataclasses import dataclass
import struct
import zlib
import numpy as np
from .imu import ImuPacket

HEADER = struct.Struct("<4sBBHIIQIIHBBI")
assert HEADER.size == 40


@dataclass
class Packet:
    flags: int
    fs: int
    first: int
    read_us: int
    fs_estimate: float
    overflow: int
    gpio: int
    bits: int
    atten: int
    session: int
    raw: np.ndarray


class Decoder:
    def __init__(self):
        self.buffer = bytearray()
        self.bad_crc = 0
        self.discarded = 0

    def feed(self, chunk):
        self.buffer.extend(chunk)
        packets = []
        while True:
            positions = [self.buffer.find(m) for m in (b"MWV2", b"IMV1")]
            start = min((x for x in positions if x >= 0), default=-1)
            if start < 0:
                n = max(0, len(self.buffer)-3)
                self.discarded += n
                del self.buffer[:n]
                break
            self.discarded += start
            del self.buffer[:start]
            if len(self.buffer) < 6:
                break
            if self.buffer[:4] == b"IMV1":
                if self.buffer[4] != 1 or self.buffer[5] not in (0, 1):
                    self.discarded += 1
                    del self.buffer[0]
                    continue
                if len(self.buffer) < 72:
                    break
                crc = struct.unpack_from("<I", self.buffer, 68)[0]
                if zlib.crc32(self.buffer[:68]) != crc:
                    self.bad_crc += 1
                    self.discarded += 1
                    del self.buffer[0]
                    continue
                packets.append(ImuPacket.decode(self.buffer))
                del self.buffer[:72]
                continue
            if len(self.buffer) < 40:
                break
            _, version, flags, n, fs, first, us, estimate, ov, gpio, bits, atten, session = HEADER.unpack_from(self.buffer)
            if version != 1 or n > 500 or not 1000 <= fs <= 200000 or bits != 12:
                self.discarded += 1
                del self.buffer[0]
                continue
            total = 44 + 2*n
            if len(self.buffer) < total:
                break
            crc = struct.unpack_from("<I", self.buffer, total-4)[0]
            if zlib.crc32(self.buffer[:total-4]) != crc:
                self.bad_crc += 1
                self.discarded += 1
                del self.buffer[0]
                continue
            raw = np.frombuffer(bytes(self.buffer[40:total-4]), dtype="<u2").copy()
            packets.append(Packet(flags, fs, first, us, estimate/1000., ov, gpio, bits, atten, session, raw))
            del self.buffer[:total]
        return packets

    @property
    def truncated(self):
        return any(m in self.buffer for m in (b"MWV2", b"IMV1"))


def encode(raw, *, first=0, fs=20000, session=1, flags=0, overflow=0, read_us=0, fs_estimate=0.):
    """For simulation/tests, not used to alter actual ADC samples."""
    raw = np.asarray(raw, dtype="<u2")
    if raw.ndim != 1 or len(raw) > 500:
        raise ValueError("Packet must contain 0..500 samples")
    header = HEADER.pack(b"MWV2", 1, flags, len(raw), fs, first, read_us,
                         round(fs_estimate*1000), overflow, 4, 12, 12, session)
    data = header + raw.tobytes()
    return data + struct.pack("<I", zlib.crc32(data))
