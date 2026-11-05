import unittest

import server


class TradingModeApiTests(unittest.TestCase):
    def setUp(self):
        self.original_state = server.state.copy()
        server.state["offset"] = 0
        server.state["tick"] = {"bid": 2060.0, "ask": 2060.001}
        server.state["candles"] = {}
        self.client = server.app.test_client()
        starts = {
            "M5": 1736121600,
            "M15": 1736121600,
            "H1": 1736121600,
            "H4": 1736121600,
        }
        for timeframe, seconds in server.TF_SECONDS.items():
            if timeframe not in starts:
                continue
            rows = []
            for index in range(140):
                close = 2000 + index * 0.1
                rows.append([
                    starts[timeframe] + index * seconds,
                    close - 0.05,
                    close + 0.1,
                    close - 0.1,
                    close,
                    1000,
                ])
            server.state["candles"][timeframe] = rows

    def tearDown(self):
        server.state.clear()
        server.state.update(self.original_state)

    def test_preset_contains_exact_mode_and_global_defaults(self):
        expected = {
            "scalping": ("M15", 2, 1.0, 1.5, 0.5, 1.0, 0.5, 6, 10, 11, 19, 16, 0, 20),
            "daytrade": ("H1", 2, 1.5, 2.0, 0.75, 1.0, 0.75, 3, 5, 10, 20, 0, 22, 20),
            "swing": ("H4", 3, 2.0, 3.0, 1.0, 1.5, 1.5, 1, 3, 1, 21, 0, 0, 20),
            "nekat": ("M5", 1, 0.8, 1.5, 0.3, 0.5, 0.4, 20, 15, 0, 23, 12, 0, 23),
        }
        fields = (
            "tf", "min_skor", "sl_atr", "rr", "breakeven_R",
            "trailing_mulai_R", "trailing_atr", "maks_transaksi_harian",
            "spread_maks_atr_persen", "jam_mulai", "jam_akhir",
            "maks_tahan_candle", "tutup_semua_jam", "tutup_jumat_jam",
        )
        for mode, values in expected.items():
            response = self.client.get(f"/api/preset?mode={mode}")
            self.assertEqual(response.status_code, 200)
            data = response.get_json()
            self.assertEqual(tuple(data[field] for field in fields), values)
            self.assertEqual(data["risiko_persen"], 0.25)
            self.assertEqual(data["maks_rugi_harian_persen"], 1)
            self.assertEqual(data["maks_rugi_beruntun"], 3)
            self.assertEqual(data["maks_drawdown_persen"], 5)

    def test_unknown_mode_is_rejected(self):
        self.assertEqual(self.client.get("/api/preset?mode=unknown").status_code, 400)
        self.assertEqual(self.client.get("/api/sinyal?mode=unknown").status_code, 400)

    def test_ingest_converts_broker_time_to_utc_before_display(self):
        broker_time = 1_800_000_000
        response = self.client.post("/ingest", json={
            "offset": 3 * 60 * 60,
            "tick": {
                "time": broker_time,
                "bid": 2000.0,
                "ask": 2000.1,
            },
            "tf": "H1",
            "candles": [[broker_time, 2000, 2001, 1999, 2000.5, 100]],
        })
        self.assertEqual(response.status_code, 200)
        tick = self.client.get("/api/tick").get_json()
        candles = self.client.get("/api/candles?tf=H1").get_json()
        expected_utc = broker_time - 3 * 60 * 60
        self.assertEqual(tick["time"], expected_utc)
        self.assertEqual(candles[0][0], expected_utc)

    def test_signal_uses_mode_default_timeframe_and_query_override(self):
        timeframe = "M15"
        start = server.state["candles"][timeframe][0][0]
        seconds = server.TF_SECONDS[timeframe]
        server.state["candles"][timeframe] = [
            [start + index * seconds,
             2000 + index * 0.01 - 0.05,
             2000 + index * 0.01 + 0.1,
             2000 + index * 0.01 - 0.1,
             2000 + index * 0.01, 1000]
            for index in range(140)
        ]
        response = self.client.get("/api/sinyal?mode=scalping&min_skor=1")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertEqual(response.get_json()["tf"], "M15")
        self.assertEqual(response.get_json()["min_skor"], 1)
        self.assertEqual(response.get_json()["sinyal_baru"], "BUY")
        rationale = response.get_json()["alasan"]
        self.assertIn("SMA20", rationale)
        self.assertIn("MACD histogram", rationale)
        self.assertIn("RSI", rationale)
        self.assertIn("arah BUY", rationale)
        self.assertTrue(response.get_json()["entry_allowed"])

    def test_signal_rejects_entry_far_from_sma50(self):
        response = self.client.get("/api/sinyal?mode=scalping&min_skor=1")

        self.assertEqual(response.status_code, 200, response.get_json())
        data = response.get_json()
        self.assertIsNone(data["sinyal_baru"])
        self.assertFalse(data["entry_allowed"])
        self.assertTrue(data["jarak_ditolak"])
        self.assertGreater(data["jarak_sma50_atr"], 3)
        self.assertIn("tidak mengejar harga", data["alasan"])

    def test_nekat_mode_signal(self):
        response = self.client.get("/api/sinyal?mode=nekat")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(data["mode"], "nekat")
        self.assertEqual(data["tf"], "M5")
        self.assertEqual(data["min_skor"], 1)

    def test_backtest_v2_and_comparison_return_required_summaries(self):
        response = self.client.get("/api/backtest_v2?mode=daytrade")
        self.assertEqual(response.status_code, 200, response.get_json())
        self.assertIn("rata_rata_R", response.get_json())
        self.assertIn("max_drawdown_persen", response.get_json())
        self.assertLessEqual(response.get_json()["jumlah_transaksi"], 100)

        comparison = self.client.get("/api/bandingkan")
        self.assertEqual(comparison.status_code, 200, comparison.get_json())
        for mode in ("scalping", "daytrade", "swing"):
            self.assertIn(mode, comparison.get_json())
            self.assertIn("peringatan", comparison.get_json()[mode])

    def test_backtest_prioritizes_stop_when_both_levels_are_hit(self):
        rows = server.state["candles"]["H1"]
        rows[61][2] = rows[61][1] + 5
        rows[61][3] = rows[61][1] - 5
        response = self.client.get("/api/backtest_v2?mode=daytrade")
        self.assertEqual(response.status_code, 200, response.get_json())
        trades = response.get_json()["transaksi"]
        self.assertTrue(trades)
        self.assertEqual(trades[0]["alasan_keluar"], "stop_loss")


if __name__ == "__main__":
    unittest.main()
