"""Run with:  python -m unittest discover -s tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as gh  # noqa: E402


class ServerTests(unittest.TestCase):
    def setUp(self):
        gh.ALERTS.clear()
        self.client = gh.app.test_client()

    def test_health(self):
        self.assertTrue(self.client.get("/api/health").get_json()["ok"])

    def test_alert_ranks_and_stores(self):
        res = self.client.post("/api/alert", json={"lat": 20.2961, "lon": 85.8245, "severity": "High", "peak": 55, "speed_kmh": 45})
        self.assertEqual(res.status_code, 200)
        body = res.get_json()
        self.assertEqual(len(body["hospitals"]), 3)
        self.assertIn("maps.google.com", body["sms_text"])
        self.assertEqual(len(self.client.get("/api/alerts").get_json()), 1)

    def test_high_severity_prefers_trauma_centre(self):
        # Standing right next to the level-0 clinic: Low picks it, High picks a trauma centre.
        low = gh.rank_hospitals(20.2900, 85.8300, "Low")[0]
        high = gh.rank_hospitals(20.2900, 85.8300, "High")[0]
        self.assertEqual(low["trauma_level"], 0)
        self.assertEqual(high["trauma_level"], 1)

    def test_bad_input_rejected(self):
        for bad in ({}, {"lat": 999, "lon": 0, "severity": "High"}, {"lat": 1, "lon": 1, "severity": "Huge"}, {"lat": "x", "lon": 1, "severity": "Low"}):
            self.assertEqual(self.client.post("/api/alert", json=bad).status_code, 400)


if __name__ == "__main__":
    unittest.main()
