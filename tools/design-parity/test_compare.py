import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

import compare


class ReviewTests(unittest.TestCase):
    def test_change_threshold_and_location(self):
        base = np.full((3, 3, 3), 255, dtype=np.int16)
        other = base.copy()
        other[0, 0, 2] -= 24
        other[1, 2, 0] -= 25
        for left, right in ((base, other), (other, base)):
            result = compare.measure(left, right)
            self.assertEqual(result["maeRGB"], round(49 / 27, 4))
            self.assertEqual(result["changedPixels"], 1)
            self.assertEqual(result["changedPercent"], round(100 / 9, 4))
            self.assertEqual(result["gridChangedPercent"][1], [0, 0, 100])
        self.assertEqual(compare.measure(base, base)["maeRGB"], 0)

    def test_require_one_capture_not_a_full_page_substitute(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "M0pyC-full.png").touch()
            with self.assertRaisesRegex(ValueError, "Missing"):
                compare.captures(path, {"M0pyC"})
            file = path / "M0pyC.png"
            file.touch()
            self.assertEqual(compare.captures(path, {"M0pyC"}), {"M0pyC": file})
            with self.assertRaisesRegex(ValueError, "manifest"):
                compare.pixels(file, "wrong-digest")
            (path / "nested").mkdir()
            (path / "nested" / file.name).touch()
            with self.assertRaisesRegex(ValueError, "Ambiguous"):
                compare.captures(path, {"M0pyC"})

    def test_never_upgrade_unverified_or_missing_state(self):
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "i16XG.png"
            self.assertEqual(compare.state(file), "unlabelled")
            rows = file.with_name("rows.json")
            rows.write_text(json.dumps([{"id": "i16XG", "status": "missing"}]))
            self.assertEqual(compare.state(file), "missing")
            rows.write_text("[]")
            with self.assertRaisesRegex(ValueError, "Need one"):
                compare.state(file)


if __name__ == "__main__":
    unittest.main()
