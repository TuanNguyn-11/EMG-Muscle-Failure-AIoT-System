import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from emg import arm_math as qm
from emg.arm_calibration import Calibration


def still(pair):
    return [(i / 50, *pair, 0., 0., 1., 1.) for i in range(51)]


class LowerReferenceTest(unittest.TestCase):
    def setUp(self):
        self.cal = Calibration()
        self.refs = [qm.axis_angle((1, 2, 3), 0.7), qm.axis_angle((3, 1, 2), -0.5)]
        self.capture('tpose', self.refs)

    def capture(self, command, pair):
        return self.cal.capture(command, still(pair), 1., 'R', False)

    def lower(self, first, second):
        return [qm.mul(qm.axis_angle((0, 1, 0), math.radians(-angle)), ref)
                for angle, ref in zip((first, second), self.refs)]

    def test_lower_capture_tolerates_world_yaw_and_forward_still_checks_direction(self):
        lowered = self.lower(45, 47)
        # The total quaternion rotation has a vertical component that the old
        # 5-degree axis test rejected, despite the correct tilt in both sensors.
        lowered = [qm.mul(qm.axis_angle((0, 0, 1), math.radians(yaw)), q)
                   for yaw, q in zip((12, -14), lowered)]
        self.capture('lower', lowered)
        with self.assertRaises(ValueError):
            self.capture('forward', [qm.mul(qm.axis_angle((0, 0, 1), -math.pi/2), q) for q in self.refs])
        self.capture('forward', [qm.mul(qm.axis_angle((0, 0, 1), math.pi/2), q) for q in self.refs])
        for mapping in self.cal.maps:
            self.assertAlmostEqual(qm.distance(mapping, qm.IDENTITY), 0., places=6)

    def test_invalid_tilt_or_mismatched_segments_preserve_first_reference(self):
        with self.assertRaisesRegex(ValueError, 'Bắp tay'):
            self.capture('lower', self.lower(10, 45))
        with self.assertRaisesRegex(ValueError, 'Cẳng tay'):
            self.capture('lower', self.lower(28, 50))
        self.assertIsNone(self.cal.pending)
        self.assertEqual(self.cal.refs, [qm.mean([q] * 51) for q in self.refs])
        self.capture('lower', self.lower(35, 40))
        self.assertIsNotNone(self.cal.pending)
