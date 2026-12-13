"""Bounded min/max overview covering the whole recording, not a rolling window.

Every received sample goes to the filter and capture.bin. Only the display is
aggregated. Each block retains endpoints and extrema for both signal channels.
"""
import numpy as np

class SessionTrace:
    def __init__(self, max_blocks=2048):
        self.max_blocks = max_blocks
        self.blocks = []
        self.group_size = 1
        self.pending = []
        self.packet_count = 0
        self.gaps = []
        self.next_expected = 0

    @staticmethod
    def merge(blocks):
        i = np.concatenate([b[0] for b in blocks])
        y = np.concatenate([b[1] for b in blocks], axis=1)
        order = np.argsort(i, kind='stable'); i, y = i[order], y[:, order]
        select = {0, len(i)-1}
        for c in y:
            select.add(int(np.argmin(c))); select.add(int(np.argmax(c)))
        k = sorted(select)
        return i[k], y[:, k]

    def add(self, first, raw, filtered):
        if first != self.next_expected:
            self.gaps.append((self.next_expected, first))
        self.next_expected = first+len(raw)
        b = (np.arange(first, first+len(raw)), np.vstack([raw, filtered]))
        self.pending.append(self.merge([b]))
        self.packet_count += 1
        if len(self.pending) >= self.group_size:
            self.blocks.append(self.merge(self.pending)); self.pending = []
        if len(self.blocks) >= 2*self.max_blocks:
            self.blocks = [self.merge(self.blocks[j:j+2]) for j in range(0, len(self.blocks), 2)]
            self.group_size *= 2

    def snapshot(self):
        blocks = self.blocks + ([self.merge(self.pending)] if self.pending else [])
        if not blocks:
            return np.empty(0), np.empty(0), np.empty(0)
        i = np.concatenate([b[0] for b in blocks]).astype(float)
        y = np.concatenate([b[1] for b in blocks], axis=1).astype(float)
        # Insert NaNs at BOTH ends of gaps. Never connect across missing data.
        if self.gaps:
            gap_i = np.array([v for pair in self.gaps for v in pair], dtype=float)
            i = np.r_[i, gap_i]
            y = np.c_[y, np.full((2, len(gap_i)), np.nan)]
            order = np.argsort(i, kind='stable'); i, y = i[order], y[:, order]
        return i, y[0], y[1]
