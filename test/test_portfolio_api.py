import unittest
import time

import server


class PortfolioApiTests(unittest.TestCase):
    def setUp(self):
        self.original_state = server.state.copy()
        server.state.update({
            "portfolio": None,
            "portfolio_received_at": 0.0,
            "bot_enabled": False,
            "bot_mode": "day_trade",
            "bot_reported_enabled": False,
            "bot_reported_mode": "day_trade",
        })
        self.client = server.app.test_client()

    def tearDown(self):
        server.state.clear()
        server.state.update(self.original_state)

    def demo_payload(self):
        return {
            "is_demo": True,
            "bot_enabled": False,
            "balance": 10000,
            "equity": 10025,
            "margin": 500,
            "free_margin": 9525,
            "currency": "USD",
            "contract_size": 100,
            "positions": [{
                "symbol": "XAUUSD",
                "side": "BUY",
                "volume": 0.01,
                "open_price": 2000,
                "current_price": 2002,
                "sl": 1997,
                "tp": 2006,
                "profit": 2,
            }],
        }

    def test_demo_portfolio_is_available_to_dashboard(self):
        response = self.client.post("/ingest/portfolio", json=self.demo_payload())
        self.assertEqual(response.status_code, 200)

        portfolio = self.client.get("/api/portfolio")
        self.assertEqual(portfolio.status_code, 200)
        data = portfolio.get_json()
        self.assertTrue(data["is_demo"])
        self.assertEqual(data["balance"], 10000)
        self.assertEqual(data["contract_size"], 100)
        self.assertEqual(data["positions"][0]["symbol"], "XAUUSD")

    def test_bot_must_be_enabled_explicitly_and_only_with_demo_feed(self):
        denied = self.client.post("/api/bot", json={"enabled": True})
        self.assertEqual(denied.status_code, 409)

        accepted = self.client.post("/ingest/portfolio", json=self.demo_payload())
        self.assertEqual(accepted.status_code, 200)
        enabled = self.client.post("/api/bot", json={"enabled": True})
        self.assertEqual(enabled.status_code, 200)
        self.assertTrue(enabled.get_json()["enabled"])

        disabled = self.client.post("/api/bot", json={"enabled": False})
        self.assertEqual(disabled.status_code, 200)
        self.assertFalse(disabled.get_json()["enabled"])

    def test_bot_mode_updates_with_preset_and_is_reported(self):
        self.client.post("/ingest/portfolio", json=self.demo_payload())

        changed = self.client.post(
            "/api/bot",
            json={"enabled": False, "mode": "nekat"},
        )
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(changed.get_json()["mode"], "nekat")

        invalid = self.client.post(
            "/api/bot",
            json={"enabled": False, "mode": "unknown"},
        )
        self.assertEqual(invalid.status_code, 400)

    def test_strategy_signal_timeframes_support_all_presets(self):
        now = int(time.time())
        server.state["tick"] = {"bid": 2069.0, "ask": 2069.2}
        for timeframe, seconds in (("M5", 300), ("M15", 900), ("H1", 3600), ("H4", 14400)):
            base = (now // seconds) * seconds - 69 * seconds
            server.state["candles"][timeframe] = [
                [base + index * seconds, 2000 + index * 0.01 - 0.05,
                 2000 + index * 0.01 + 0.1, 2000 + index * 0.01 - 0.1,
                 2000 + index * 0.01, 1000]
                for index in range(70)
            ]
            response = self.client.get(f"/api/sinyal?tf={timeframe}")
            self.assertEqual(response.status_code, 200, response.get_json())
            self.assertEqual(response.get_json()["sinyal_baru"], "BUY")

    def test_non_demo_feed_is_rejected_and_disables_bot(self):
        self.client.post("/ingest/portfolio", json=self.demo_payload())
        self.client.post("/api/bot", json={"enabled": True})
        live_payload = self.demo_payload()
        live_payload["is_demo"] = False

        response = self.client.post("/ingest/portfolio", json=live_payload)
        self.assertEqual(response.status_code, 403)
        self.assertFalse(self.client.get("/api/bot").get_json()["enabled"])


if __name__ == "__main__":
    unittest.main()
