"""Regression checks for stable Asura chapter-cache IDs."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "extractor"))

from shared.series_ids import canonical_asura_series_id


class AsuraSeriesIdTests(unittest.TestCase):
    def test_new_public_slug_uses_existing_database_id(self):
        self.assertEqual(
            canonical_asura_series_id(
                "regressing-as-the-reincarnated-bastard-of-the-sword-clan"
            ),
            "regressing-as-the-reincarnated-bastard-of-the-swor",
        )

    def test_old_slug_remains_unchanged(self):
        old = "regressing-as-the-reincarnated-bastard-of-the-swor"
        self.assertEqual(canonical_asura_series_id(old), old)

    def test_unrelated_titles_remain_unchanged(self):
        self.assertEqual(canonical_asura_series_id("eleceed"), "eleceed")


if __name__ == "__main__":
    unittest.main()
