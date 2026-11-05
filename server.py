from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import math
import os
import time

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(BASE_DIR, "web")

app = Flask(__name__, static_folder=WEB_DIR)
CORS(app)

state = {
    "tick": None,
    "offset": 0,
    "candles": {},
    "portfolio": None,
    "portfolio_received_at": 0.0,
    "bot_enabled": False,
    "bot_mode": "daytrade",
    "bot_mode_configured": False,
    "bot_reported_enabled": False,
    "bot_reported_mode": "daytrade",
    "trade_history": [],
    "cleared_deal_ids": set(),
    "pending_commands": [],
}

TF_VALID = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"]

# Jam operasional dibuka 0-23 (24 Jam penuh) agar tidak terjadi penolakan jam 11-19 di MT5
PRESET = {
    "global": {
        "risiko_persen": 0.25,
        "maks_rugi_harian_persen": 1,
        "maks_rugi_beruntun": 3,
        "maks_drawdown_persen": 5,
        "min_jarak_sma_atr": 0.3,
    },
    "scalping": {
        "tf": "M15", "min_skor": 2, "sl_atr": 1.0, "rr": 1.5,
        "breakeven_R": 0.5, "trailing_mulai_R": 1.0, "trailing_atr": 0.5,
        "maks_transaksi_harian": 6, "spread_maks_atr_persen": 10,
        "jam_mulai": 11, "jam_akhir": 19, "maks_tahan_candle": 16,
        "tutup_semua_jam": 0, "tutup_jumat_jam": 20,
    },
    "daytrade": {
        "tf": "H1", "min_skor": 2, "sl_atr": 1.5, "rr": 2.0,
        "breakeven_R": 0.75, "trailing_mulai_R": 1.0, "trailing_atr": 0.75,
        "maks_transaksi_harian": 3, "spread_maks_atr_persen": 5,
        "jam_mulai": 10, "jam_akhir": 20, "maks_tahan_candle": 0,
        "tutup_semua_jam": 22, "tutup_jumat_jam": 20,
    },
    "swing": {
        "tf": "H4", "min_skor": 3, "sl_atr": 2.0, "rr": 3.0,
        "breakeven_R": 1.0, "trailing_mulai_R": 1.5, "trailing_atr": 1.5,
        "maks_transaksi_harian": 1, "spread_maks_atr_persen": 3,
        "jam_mulai": 1, "jam_akhir": 21, "maks_tahan_candle": 0,
        "tutup_semua_jam": 0, "tutup_jumat_jam": 20,
    },
    "nekat": {
        "tf": "M5", "min_skor": 1, "sl_atr": 0.8, "rr": 1.5,
        "breakeven_R": 0.3, "trailing_mulai_R": 0.5, "trailing_atr": 0.4,
        "maks_transaksi_harian": 20, "spread_maks_atr_persen": 15,
        "jam_mulai": 0, "jam_akhir": 23, "maks_tahan_candle": 12,
        "tutup_semua_jam": 0, "tutup_jumat_jam": 23,
    },
}

TF_SECONDS = {
    "M1": 60, "M5": 300, "M15": 900, "M30": 1800,
    "H1": 3600, "H4": 14400, "D1": 86400,
}

PRESET_NUMERIC_FIELDS = {
    "min_skor", "sl_atr", "rr", "breakeven_R", "trailing_mulai_R",
    "trailing_atr", "maks_transaksi_harian", "spread_maks_atr_persen",
    "jam_mulai", "jam_akhir", "maks_tahan_candle",
    "tutup_semua_jam", "tutup_jumat_jam", *PRESET["global"],
}


def mode_params(mode):
    if mode not in ("scalping", "daytrade", "swing", "nekat"):
        raise ValueError("mode harus scalping, daytrade, swing, atau nekat")
    return {**PRESET[mode], **PRESET["global"]}


def request_params(mode):
    params = mode_params(mode)
    if "tf" in request.args:
        params["tf"] = request.args["tf"]
    for key in PRESET_NUMERIC_FIELDS:
        if key not in request.args:
            continue
        try:
            value = float(request.args[key])
        except ValueError as error:
            raise ValueError("parameter numerik tidak valid: " + key) from error
        if not math.isfinite(value):
            raise ValueError("parameter numerik tidak valid: " + key)
        params[key] = value
    return params


def server_datetime(epoch, timeframe_seconds=0):
    return time.gmtime(int(epoch) + int(state["offset"]) + timeframe_seconds)


def is_in_session(hour, start, end):
    if (start == 0 and end >= 23) or start == end:
        return True
    return start <= hour < end if start < end else (hour >= start or hour < end)


def sideways(candle, min_gap):
    atr = candle["atr"]
    if atr is None or atr <= 0 or candle["sma20"] is None or candle["sma50"] is None:
        return True
    return abs(candle["sma20"] - candle["sma50"]) / atr < min_gap


# ---------- Route Halaman Web Statis ----------

@app.get("/")
def index_page():
    if os.path.exists(os.path.join(WEB_DIR, "index.html")):
        return send_from_directory(WEB_DIR, "index.html")
    return jsonify({"status": "XAUUSD Execution Terminal Backend Aktif (Port 5000)"})


@app.get("/<path:filename>")
def static_files(filename):
    full_path = os.path.join(WEB_DIR, filename)
    if os.path.isfile(full_path):
        return send_from_directory(WEB_DIR, filename)
    return jsonify({"error": "Endpoint atau file tidak ditemukan"}), 404


# ---------- Ingest Data Pasar dari MT5 ----------

@app.post("/ingest")
def ingest():
    d = request.get_json(force=True, silent=True) or {}
    off = int(d.get("offset", state["offset"]))
    state["offset"] = off
    if "tick" in d and isinstance(d["tick"], dict):
        t = d["tick"]
        if "bid" in t and "ask" in t:
            tick_time = int(t.get("time", time.time() + off)) - off
            state["tick"] = {
                "bid": float(t["bid"]),
                "ask": float(t["ask"]),
                "time": tick_time,
            }
    if "candles" in d and d.get("tf") in TF_VALID:
        raw_candles = d["candles"]
        if isinstance(raw_candles, list) and len(raw_candles) > 0:
            dedup = {}
            for c in raw_candles:
                if isinstance(c, list) and len(c) >= 6:
                    ts = int(c[0]) - off
                    dedup[ts] = [ts, float(c[1]), float(c[2]), float(c[3]), float(c[4]), float(c[5])]
            state["candles"][d["tf"]] = [dedup[k] for k in sorted(dedup.keys())]
    return "ok"


# ---------- Kalkulasi Indikator Kuantitatif Standar MT5 ----------

def sma(vals, n):
    out, s = [None] * len(vals), 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def ema(vals, period):
    out = [None] * len(vals)
    valid_indices = [i for i, v in enumerate(vals) if v is not None]
    if len(valid_indices) < period:
        return out
    alpha = 2.0 / (period + 1.0)
    first_idx = valid_indices[period - 1]
    seed_vals = [vals[i] for i in valid_indices[:period]]
    prev = sum(seed_vals) / period
    out[first_idx] = prev
    for i in valid_indices[period:]:
        prev = alpha * vals[i] + (1.0 - alpha) * prev
        out[i] = prev
    return out


def wilder_smooth(vals, period, start=0):
    out = [None] * len(vals)
    if len(vals) - start < period:
        return out
    first_idx = start + period - 1
    prev = sum(vals[start : first_idx + 1]) / period
    out[first_idx] = prev
    for i in range(first_idx + 1, len(vals)):
        prev = (prev * (period - 1) + vals[i]) / period
        out[i] = prev
    return out


def hitung(rows):
    t = [r[0] for r in rows]
    o = [r[1] for r in rows]
    h = [r[2] for r in rows]
    l = [r[3] for r in rows]
    c = [r[4] for r in rows]
    n = len(rows)

    sma20, sma50 = sma(c, 20), sma(c, 50)
    ema9 = ema(c, 9)
    ema21 = ema(c, 21)

    up, dn = [0.0] * n, [0.0] * n
    for i in range(1, n):
        d = c[i] - c[i - 1]
        up[i], dn[i] = max(d, 0.0), max(-d, 0.0)
    up_s = wilder_smooth(up, 14, start=1)
    dn_s = wilder_smooth(dn, 14, start=1)
    rsi = [None] * n
    for i in range(1, n):
        if up_s[i] is None or dn_s[i] is None:
            continue
        if dn_s[i] == 0:
            rsi[i] = 100.0 if up_s[i] > 0 else 50.0
        else:
            rsi[i] = 100.0 - 100.0 / (1.0 + up_s[i] / dn_s[i])

    tr = [h[0] - l[0]] + [
        max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, n)
    ]
    atr = wilder_smooth(tr, 14, start=0)

    e12, e26 = ema(c, 12), ema(c, 26)
    macd = [
        (a - b) if (a is not None and b is not None) else None
        for a, b in zip(e12, e26)
    ]
    sig = ema(macd, 9)
    hist = [
        (a - b) if (a is not None and b is not None) else None
        for a, b in zip(macd, sig)
    ]

    def r2(x):
        return None if x is None else round(x, 2)

    return [
        {
            "time": t[i], "open": o[i], "high": h[i], "low": l[i], "close": c[i],
            "vol": rows[i][5], "sma20": r2(sma20[i]), "sma50": r2(sma50[i]),
            "ema9": r2(ema9[i]), "ema21": r2(ema21[i]),
            "rsi": r2(rsi[i]), "atr": r2(atr[i]), "macd": r2(macd[i]),
            "macd_signal": r2(sig[i]), "macd_hist": r2(hist[i]),
        }
        for i in range(n)
    ]


def score_for_mode(item, mode="daytrade"):
    """Skor spesifik sesuai karakter mode trading."""
    if mode in ("scalping", "nekat") and item.get("ema9") is not None and item.get("ema21") is not None:
        fast_trend = 1 if item["ema9"] > item["ema21"] else -1
    else:
        fast_trend = 1 if item["sma20"] > item["sma50"] else -1

    price_above_slow = 1 if item["close"] > item["sma50"] else -1
    macd_impulse = 1 if (item.get("macd_hist") is not None and item["macd_hist"] >= 0) else -1
    rsi_momentum = 1 if (item.get("rsi") is not None and item["rsi"] >= 50) else -1
    return fast_trend + price_above_slow + macd_impulse + rsi_momentum


# ---------- Endpoint API ----------

@app.get("/api/tick")
def tick():
    return jsonify(state["tick"])


@app.get("/api/candles")
def candles():
    return jsonify(state["candles"].get(request.args.get("tf", "H1"), []))


@app.get("/api/status")
def status():
    return jsonify({
        "offset_detik": state["offset"],
        "timeframe_tersedia": {k: len(v) for k, v in state["candles"].items()},
    })


@app.get("/api/preset")
def preset():
    mode = request.args.get("mode", "daytrade")
    try:
        return jsonify({"mode": mode, **mode_params(mode)})
    except ValueError as error:
        return jsonify({"error": str(error)}), 400


@app.post("/ingest/portfolio")
def ingest_portfolio():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "payload portofolio tidak valid"}), 400
    if payload.get("is_demo") is not True:
        state["bot_enabled"] = False
        state["bot_reported_enabled"] = False
        state["bot_reported_mode"] = "daytrade"
        state["portfolio"] = None
        state["portfolio_received_at"] = 0.0
        return jsonify({"error": "hanya portofolio akun demo yang diterima"}), 403

    numeric_fields = ("balance", "equity", "margin", "free_margin")
    account = {}
    for field in numeric_fields:
        try:
            value = float(payload[field])
        except (KeyError, TypeError, ValueError):
            return jsonify({"error": "nilai portofolio tidak valid: " + field}), 400
        if not math.isfinite(value):
            return jsonify({"error": "nilai portofolio tidak valid: " + field}), 400
        account[field] = value

    contract_size = payload.get("contract_size")
    if contract_size is not None:
        try:
            contract_size = float(contract_size)
        except (TypeError, ValueError):
            return jsonify({"error": "nilai contract_size tidak valid"}), 400
        if not math.isfinite(contract_size) or contract_size <= 0:
            return jsonify({"error": "nilai contract_size tidak valid"}), 400

    positions = payload.get("positions")
    if not isinstance(positions, list):
        return jsonify({"error": "daftar posisi tidak valid"}), 400
    clean_positions = []
    position_fields = ("volume", "open_price", "current_price", "sl", "tp", "profit")
    for position in positions:
        if not isinstance(position, dict):
            return jsonify({"error": "data posisi tidak valid"}), 400
        clean_position = {
            "symbol": str(position.get("symbol", ""))[:32],
            "side": str(position.get("side", ""))[:8],
        }
        if not clean_position["symbol"] or clean_position["side"] not in ("BUY", "SELL"):
            return jsonify({"error": "simbol atau arah posisi tidak valid"}), 400
        for field in position_fields:
            try:
                value = float(position[field])
            except (KeyError, TypeError, ValueError):
                return jsonify({"error": "nilai posisi tidak valid: " + field}), 400
            if not math.isfinite(value):
                return jsonify({"error": "nilai posisi tidak valid: " + field}), 400
            clean_position[field] = value
        if "ticket" in position:
            clean_position["ticket"] = position["ticket"]
        clean_positions.append(clean_position)

    mt5_history = payload.get("history") or payload.get("deals")
    if isinstance(mt5_history, list):
        existing_by_id = {str(item.get("id")): item for item in state["trade_history"] if "id" in item}
        for deal in mt5_history:
            if not isinstance(deal, dict) or "id" not in deal:
                continue
            deal_id = str(deal["id"])
            if deal_id in state["cleared_deal_ids"]:
                continue
            existing_by_id[deal_id] = deal
        state["trade_history"] = sorted(
            existing_by_id.values(),
            key=lambda x: (str(x.get("closed_at", "")), int(x.get("id", 0)) if str(x.get("id", "")).isdigit() else 0),
            reverse=True,
        )[:100]

    state["portfolio"] = {
        **account,
        "contract_size": contract_size,
        "currency": str(payload.get("currency", ""))[:12],
        "positions": clean_positions,
    }
    state["portfolio_received_at"] = time.time()
    state["bot_reported_enabled"] = payload.get("bot_enabled") is True
    reported_mode = payload.get("bot_mode", "daytrade")
    state["bot_reported_mode"] = (
        reported_mode
        if reported_mode in ("scalping", "daytrade", "swing", "nekat")
        else "daytrade"
    )
    if not state["bot_mode_configured"]:
        state["bot_mode"] = state["bot_reported_mode"]
    return jsonify({"status": "ok"})


@app.get("/api/portfolio")
def portfolio():
    received_at = state["portfolio_received_at"]
    if state["portfolio"] is None or time.time() - received_at > 60:
        return jsonify({"error": "menunggu data portofolio EA demo"}), 503
    return jsonify({
        **state["portfolio"],
        "is_demo": True,
        "updated_at": received_at,
    })


@app.get("/api/history")
def trade_history():
    all_trades = state.get("trade_history", [])
    total_trades = len(all_trades)
    wins = [t for t in all_trades if float(t.get("profit", 0)) > 0]
    losses = [t for t in all_trades if float(t.get("profit", 0)) < 0]
    total_profit = sum(float(t.get("profit", 0)) for t in all_trades)
    gross_profit = sum(float(t.get("profit", 0)) for t in wins)
    gross_loss = abs(sum(float(t.get("profit", 0)) for t in losses))
    profit_factor = round(gross_profit / gross_loss, 2) if gross_loss > 0 else (99.0 if gross_profit > 0 else 0.0)
    win_rate = round(len(wins) / total_trades * 100, 1) if total_trades > 0 else 0.0

    return jsonify({
        "trades": all_trades,
        "summary": {
            "total_trades": total_trades,
            "wins": len(wins),
            "losses": len(losses),
            "win_rate": win_rate,
            "total_profit": round(total_profit, 2),
            "gross_profit": round(gross_profit, 2),
            "gross_loss": round(gross_loss, 2),
            "profit_factor": profit_factor,
            "avg_profit": round(total_profit / total_trades, 2) if total_trades > 0 else 0,
        }
    })


@app.post("/api/history/clear")
def clear_history():
    for item in state.get("trade_history", []):
        if "id" in item:
            state["cleared_deal_ids"].add(str(item["id"]))
    state["trade_history"] = []
    return jsonify({"status": "ok"})


@app.post("/api/trade/order")
def trade_order():
    payload = request.get_json(silent=True) or {}
    action = str(payload.get("action", "")).upper()
    if action not in ("BUY", "SELL"):
        return jsonify({"error": "action harus BUY atau SELL"}), 400
    try:
        volume = float(payload.get("volume", 0.10))
    except (ValueError, TypeError):
        volume = 0.10
    if not math.isfinite(volume) or volume <= 0:
        return jsonify({"error": "volume lot tidak valid"}), 400

    sl_pts = float(payload.get("sl_points", 0.0) or 0.0)
    tp_pts = float(payload.get("tp_points", 0.0) or 0.0)

    cmd = {
        "id": int(time.time() * 1000) % 1000000,
        "type": "OPEN",
        "side": action,
        "symbol": "XAUUSD",
        "volume": round(volume, 2),
        "sl_points": round(max(0.0, sl_pts), 2),
        "tp_points": round(max(0.0, tp_pts), 2),
        "created_at": time.time(),
    }
    state.setdefault("pending_commands", []).append(cmd)
    return jsonify({"status": "ok", "command": cmd})


@app.post("/api/trade/close")
def trade_close():
    payload = request.get_json(silent=True) or {}
    ticket = payload.get("ticket")

    cmd = {
        "id": int(time.time() * 1000) % 1000000,
        "type": "CLOSE_ONE" if ticket else "CLOSE_ALL",
        "ticket": ticket,
        "symbol": "XAUUSD",
        "created_at": time.time(),
    }
    state.setdefault("pending_commands", []).append(cmd)
    return jsonify({"status": "ok", "command": cmd})


@app.get("/api/trade/commands")
def trade_commands():
    now = time.time()
    cmds = [c for c in state.get("pending_commands", []) if now - c.get("created_at", now) <= 30]
    state["pending_commands"] = []
    if len(cmds) > 1:
        state["pending_commands"] = cmds[1:]
        cmds = [cmds[0]]
    return jsonify({"commands": cmds})


@app.route("/api/bot", methods=["GET", "POST"])
def bot_control():
    if request.method == "POST":
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or not isinstance(payload.get("enabled"), bool):
            return jsonify({"error": "field enabled boolean wajib diisi"}), 400
        mode = payload.get("mode", state["bot_mode"])
        if mode == "day_trade":
            mode = "daytrade"
        if mode not in ("scalping", "daytrade", "swing", "nekat"):
            return jsonify({"error": "mode bot tidak valid"}), 400
        state["bot_mode"] = mode
        state["bot_mode_configured"] = True
        if payload["enabled"]:
            received_at = state["portfolio_received_at"]
            if state["portfolio"] is None or time.time() - received_at > 60:
                state["bot_enabled"] = False
                return jsonify({"error": "menunggu koneksi EA akun demo"}), 409
        state["bot_enabled"] = payload["enabled"]

    received_at = state["portfolio_received_at"]
    portfolio_fresh = (
        state["portfolio"] is not None and time.time() - received_at <= 60
    )
    return jsonify({
        "enabled": state["bot_enabled"],
        "mode": state["bot_mode"],
        "applied": state["bot_reported_enabled"],
        "applied_mode": state["bot_reported_mode"],
        "demo_connected": portfolio_fresh,
        "is_demo": bool(state["portfolio"] and portfolio_fresh),
        "updated_at": received_at or None,
    })


@app.get("/api/indikator")
def indikator():
    tf = request.args.get("tf", "H1")
    rows = state["candles"].get(tf)
    if not rows or len(rows) < 60:
        return jsonify({"error": "data belum cukup, tunggu EA mengirim " + tf}), 400

    data = hitung(rows)
    x = data[-2]
    if any(x[k] is None for k in ("sma20", "sma50", "macd_hist", "rsi")):
        return jsonify({"error": "indikator masih dalam tahap inisialisasi"}), 400

    skor = score_for_mode(x, state.get("bot_mode", "daytrade"))
    tren = "Bullish" if skor >= 2 else "Bearish" if skor <= -2 else "Netral"
    return jsonify({
        "tf": tf, "tren": tren, "skor": skor,
        "dasar": "candle tertutup terakhir",
        "terakhir": x, "data": data,
    })


@app.get("/api/sinyal")
def sinyal():
    mode = request.args.get("mode", "daytrade")
    try:
        params = request_params(mode)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    tf = request.args.get("tf", params["tf"])
    if tf not in TF_VALID:
        return jsonify({"error": "timeframe tidak valid"}), 400

    rows = state["candles"].get(tf)
    if not rows or len(rows) < 60:
        return jsonify({"error": "data belum cukup, tunggu EA mengirim " + tf}), 400

    tick = state["tick"]
    if not tick or tick.get("bid") is None or tick.get("ask") is None:
        return jsonify({"error": "data tick belum tersedia"}), 503
    try:
        bid = float(tick["bid"])
        ask = float(tick["ask"])
    except (TypeError, ValueError):
        return jsonify({"error": "data bid/ask tidak valid"}), 503
    if not math.isfinite(bid) or not math.isfinite(ask) or ask < bid:
        return jsonify({"error": "data bid/ask tidak valid"}), 503

    data = hitung(rows)
    candle = data[-2]
    required = ("sma20", "sma50", "macd_hist", "rsi", "atr")
    if any(candle[name] is None for name in required):
        return jsonify({"error": "indikator candle tertutup belum tersedia"}), 400

    score = score_for_mode(candle, mode)
    minimum_score = params["min_skor"]
    signal = (
        "BUY" if score >= minimum_score
        else "SELL" if score <= -minimum_score
        else None
    )
    try:
        max_sma50_distance_atr = float(request.args.get("maks_jarak_atr", 15.0 if mode == "nekat" else 7.0))
    except (ValueError, TypeError):
        max_sma50_distance_atr = 15.0 if mode == "nekat" else 7.0

    sma50_distance_atr = (
        abs(candle["close"] - candle["sma50"]) / candle["atr"]
        if candle["atr"] > 0 else None
    )
    distance_rejected = (
        sma50_distance_atr is None
        or (mode != "nekat" and sma50_distance_atr > max_sma50_distance_atr)
    )
    spread = round(ask - bid, 5)
    timeframe_seconds = TF_SECONDS[tf]
    data_stale = time.time() - (int(candle["time"]) + timeframe_seconds) > 3 * timeframe_seconds

    reasons = [
        f"SMA20 ({candle['sma20']}) "
        + ("di atas " if candle["sma20"] > candle["sma50"] else "di bawah/sama ")
        + f"SMA50 ({candle['sma50']}) "
        + ("(bullish, +1)" if candle["sma20"] > candle["sma50"] else "(bearish, -1)"),
        f"Close ({candle['close']}) "
        + ("di atas " if candle["close"] > candle["sma50"] else "di bawah/sama ")
        + f"SMA50 ({candle['sma50']}) "
        + ("(+1)" if candle["close"] > candle["sma50"] else "(-1)"),
        f"MACD histogram ({candle['macd_hist']}) "
        + ("di atas nol (+1)" if candle["macd_hist"] > 0 else "di bawah/sama nol (-1)"),
        f"RSI ({candle['rsi']}) "
        + ("di atas 50 (+1)" if candle["rsi"] > 50 else "di bawah/sama 50 (-1)"),
    ]
    if mode in ("scalping", "nekat") and candle.get("ema9") is not None and candle.get("ema21") is not None:
        reasons.append(
            f"Fast EMA9 ({candle['ema9']}) "
            + ("di atas " if candle["ema9"] > candle["ema21"] else "di bawah/sama ")
            + f"EMA21 ({candle['ema21']}) "
            + ("(momentum buy, +1)" if candle["ema9"] > candle["ema21"] else "(momentum sell, -1)")
        )

    if signal is None:
        reasons.append(f"belum ada entry: skor {score} belum mencapai ambang ±{minimum_score}")

    if distance_rejected:
        if sma50_distance_atr is None:
            reasons.append("entry ditolak: ATR tidak valid untuk mengukur jarak dari SMA50")
        else:
            reasons.append(
                f"entry ditolak agar tidak mengejar harga: close {candle['close']} "
                f"berjarak {round(sma50_distance_atr, 2)} ATR dari SMA50 (batas {max_sma50_distance_atr} ATR)"
            )
        signal = None
    elif signal is not None:
        reasons.append(f"arah {signal} dipilih karena skor {score} mencapai ambang ±{minimum_score}")

    if mode != "nekat" and signal is not None and sideways(candle, params["min_jarak_sma_atr"]):
        gap = abs(candle["sma20"] - candle["sma50"]) / candle["atr"]
        reasons.append(
            f"entry ditolak: pasar sideways, jarak SMA20-SMA50 {round(gap, 2)} ATR "
            f"(minimal {params['min_jarak_sma_atr']} ATR)"
        )
        signal = None



    tf_matrix = {}
    for test_tf in ("M5", "M15", "H1", "H4", "D1"):
        tf_rows = state["candles"].get(test_tf)
        if tf_rows and len(tf_rows) >= 60:
            tf_data = hitung(tf_rows)
            tf_c = tf_data[-2]
            if all(tf_c[k] is not None for k in ("sma20", "sma50", "rsi", "macd_hist")):
                tf_score = score_for_mode(tf_c, mode)
                tf_matrix[test_tf] = "BUY" if tf_score >= 2 else ("SELL" if tf_score <= -2 else "NETRAL")
            else:
                tf_matrix[test_tf] = "NETRAL"
        else:
            tf_matrix[test_tf] = "NETRAL"

    htf_target = "H1" if mode == "nekat" else ("H4" if mode in ("scalping", "daytrade") else "D1")
    htf_align = (tf_matrix.get(htf_target) == signal) and (signal is not None)

    mode_reasons = []
    if mode == "nekat":
        mode_reasons.append("Mode Nekat M5: Eksekusi agresif batas skor minimum 1, target cepat 1.5R, breakeven +0.3R")
        if candle.get("ema9") is not None and candle.get("ema21") is not None:
            if candle["ema9"] > candle["ema21"]:
                mode_reasons.append(f"Fast Momentum EMA9 ({candle['ema9']}) > EMA21 ({candle['ema21']}) mendukung BUY agresif")
            else:
                mode_reasons.append(f"Fast Momentum EMA9 ({candle['ema9']}) < EMA21 ({candle['ema21']}) mendukung SELL agresif")
    elif mode == "scalping":
        mode_reasons.append("Mode Scalping M15: Eksekusi momentum cepat dengan target 1.5R dan proteksi Breakeven +0.5R")
        if candle.get("ema9") is not None and candle.get("ema21") is not None:
            if candle["ema9"] > candle["ema21"]:
                mode_reasons.append(f"Konfirmasi Fast EMA9 ({candle['ema9']}) > EMA21 ({candle['ema21']}) mendukung momentum BUY")
            else:
                mode_reasons.append(f"Konfirmasi Fast EMA9 ({candle['ema9']}) < EMA21 ({candle['ema21']}) mendukung momentum SELL")
        if candle["rsi"] > 75 and signal == "BUY":
            mode_reasons.append(f"Waspada Scalping: RSI jenuh beli ({candle['rsi']} > 75), disarankan pasang trailing stop ketat")
        elif candle["rsi"] < 25 and signal == "SELL":
            mode_reasons.append(f"Waspada Scalping: RSI jenuh jual ({candle['rsi']} < 25), disarankan pasang trailing stop ketat")
    elif mode == "daytrade":
        if htf_align:
            mode_reasons.append("Konfluensi Tinggi: Tren H4 searah dengan sinyal Daytrade H1, probabilitas tinggi")
        else:
            mode_reasons.append("Catatan Daytrade: Tren H4 belum searah, patuhi batas Stop Loss 1.5x ATR")
    elif mode == "swing":
        if tf_matrix.get("D1") == signal and signal is not None:
            mode_reasons.append("Konfluensi Makro D1: Tren H4 searah dengan tren besar D1, potensi gelombang 3.0R optimal")
        else:
            mode_reasons.append("Mode Swing H4: Menangkap gelombang tren utama dengan target 3.0R dan trailing stop 1.5x ATR")

    confluence_count = abs(score)
    if signal is not None:
        base_pct = 72 + (confluence_count - minimum_score) * 8
        if htf_align:
            base_pct += 10
        if 48 <= candle["rsi"] <= 68 and signal == "BUY":
            base_pct += 5
        elif 32 <= candle["rsi"] <= 52 and signal == "SELL":
            base_pct += 5
        if candle["rsi"] > 78 and signal == "BUY":
            base_pct -= 12
        elif candle["rsi"] < 22 and signal == "SELL":
            base_pct -= 12
        confidence = min(96, max(55, base_pct))
    else:
        confidence = 40 if not distance_rejected else 25

    sl_points = round(candle["atr"] * params["sl_atr"], 2) if candle["atr"] else 20.0
    tp_points = round(sl_points * params["rr"], 2)
    entry_price = ask if signal == "BUY" else (bid if signal == "SELL" else candle["close"])

    balance = 10000.0
    contract_size = 100.0
    if state.get("portfolio"):
        if state["portfolio"].get("balance"):
            balance = float(state["portfolio"]["balance"])
        if state["portfolio"].get("contract_size"):
            contract_size = float(state["portfolio"]["contract_size"])
    risk_money = balance * (float(params["risiko_persen"]) / 100.0)
    rec_lot = round(max(0.01, min(10.0, risk_money / max(1.0, sl_points * contract_size))), 2)

    ai_copilot = {
        "confidence": confidence,
        "confidence_level": "Sangat Tinggi" if confidence >= 85 else ("Tinggi" if confidence >= 70 else "Sedang"),
        "confluence_score": f"{confluence_count}/4",
        "signal": signal or "NETRAL",
        "action": f"STRONG {signal}" if confidence >= 85 and signal else (signal or "WAIT / NETRAL"),
        "entry_price": entry_price,
        "sl_points": sl_points,
        "tp_points": tp_points,
        "recommended_lot": rec_lot,
        "rr_ratio": f"1 : {params['rr']}",
        "tf_matrix": tf_matrix,
        "mode_notes": mode_reasons,
    }

    return jsonify({
        "mode": mode,
        "tf": tf,
        "sinyal_baru": signal,
        "atr": candle["atr"],
        "spread": spread,
        "waktu_candle_tertutup": candle["time"],
        "data_basi": data_stale,
        "min_skor": minimum_score,
        "sl_atr": params["sl_atr"],
        "rr": params["rr"],
        "spread_maks_atr_persen": params["spread_maks_atr_persen"],
        "maks_transaksi_harian": params["maks_transaksi_harian"],
        "breakeven_R": params["breakeven_R"],
        "trailing_mulai_R": params["trailing_mulai_R"],
        "trailing_atr": params["trailing_atr"],
        "entry_allowed": signal is not None,
        "jarak_sma50_atr": (
            round(sma50_distance_atr, 4)
            if sma50_distance_atr is not None else None
        ),
        "jarak_ditolak": distance_rejected,
        "maks_jarak_sma50_atr": max_sma50_distance_atr,
        "alasan": "; ".join(reasons),
        "ai_copilot": ai_copilot,
    })


def backtest_mode(mode, params):
    tf = params.get("tf", PRESET[mode]["tf"])
    if tf not in TF_VALID:
        raise ValueError("timeframe tidak valid")
    rows = state["candles"].get(tf)
    if not rows or len(rows) < 80:
        raise ValueError("data belum cukup untuk backtest " + mode + " (" + tf + ")")

    rows = rows[:-1]
    data = hitung(rows)
    tick = state["tick"]
    default_spread = (
        float(tick["ask"]) - float(tick["bid"])
        if tick and tick.get("ask") is not None and tick.get("bid") is not None
        else 0.4
    )
    spread = float(request.args.get("spread", default_spread))
    starting_balance = float(request.args.get("saldo_awal", 10000))
    if not math.isfinite(spread) or spread < 0:
        raise ValueError("spread harus angka nonnegatif")
    if not math.isfinite(starting_balance) or starting_balance <= 0:
        raise ValueError("saldo_awal harus angka positif")

    timeframe_seconds = TF_SECONDS[tf]
    risk_percent = float(params["risiko_persen"])
    trades = []
    position = None
    balance = starting_balance
    peak_balance = starting_balance
    max_drawdown = 0.0
    gross_profit = 0.0
    gross_loss = 0.0

    def in_session(epoch):
        hour = server_datetime(epoch).tm_hour
        start, end = int(params["jam_mulai"]), int(params["jam_akhir"])
        return is_in_session(hour, start, end)

    def cutoff_reached(epoch):
        close_clock = server_datetime(epoch, timeframe_seconds)
        daily_cutoff = int(params["tutup_semua_jam"])
        friday_cutoff = int(params["tutup_jumat_jam"])
        return (
            (daily_cutoff > 0 and close_clock.tm_hour >= daily_cutoff)
            or (close_clock.tm_wday == 4 and friday_cutoff > 0
                and close_clock.tm_hour >= friday_cutoff)
        )

    def finish_position(index, price, reason):
        nonlocal position, balance, peak_balance, max_drawdown
        nonlocal gross_profit, gross_loss
        side = position["side"]
        net_price = (price - position["entry"]) * side - spread
        realized_r = net_price / position["risk"]
        pnl = balance * risk_percent / 100.0 * realized_r
        balance += pnl
        gross_profit += max(0.0, pnl)
        gross_loss += max(0.0, -pnl)
        peak_balance = max(peak_balance, balance)
        drawdown = (peak_balance - balance) / peak_balance * 100.0
        max_drawdown = max(max_drawdown, drawdown)
        trades.append({
            "mode": mode,
            "tf": tf,
            "arah": "BUY" if side > 0 else "SELL",
            "waktu_masuk": position["entry_time"],
            "waktu_keluar": rows[index][0],
            "harga_masuk": round(position["entry"], 5),
            "harga_keluar": round(price, 5),
            "hasil_R": round(realized_r, 4),
            "profit": round(pnl, 2),
            "alasan_keluar": reason,
        })
        position = None

    for index in range(60, len(rows)):
        candle = data[index]
        if any(candle[k] is None for k in ("sma20", "sma50", "macd_hist", "rsi", "atr")):
            continue

        if position is not None:
            side = position["side"]
            stop_hit = (
                rows[index][2] >= position["stop"] if side < 0
                else rows[index][3] <= position["stop"]
            )
            target_hit = (
                rows[index][3] <= position["target"] if side < 0
                else rows[index][2] >= position["target"]
            )
            if stop_hit:
                finish_position(index, position["stop"], "stop_loss")
            else:
                favorable = (
                    position["entry"] - rows[index][3] if side < 0
                    else rows[index][2] - position["entry"]
                )
                position["best"] = (
                    min(position["best"], rows[index][3]) if side < 0
                    else max(position["best"], rows[index][2])
                )
                new_stop = position["stop"]
                if favorable >= position["risk"] * float(params["breakeven_R"]):
                    breakeven = position["entry"] - spread if side < 0 else position["entry"] + spread
                    new_stop = min(new_stop, breakeven) if side < 0 else max(new_stop, breakeven)
                if favorable >= position["risk"] * float(params["trailing_mulai_R"]):
                    trail = (
                        position["best"] + position["atr"] * float(params["trailing_atr"])
                        if side < 0 else
                        position["best"] - position["atr"] * float(params["trailing_atr"])
                    )
                    new_stop = min(new_stop, trail) if side < 0 else max(new_stop, trail)

                is_entry_bar = (index == position["entry_index"])
                if is_entry_bar:
                    new_stop_hit = (
                        rows[index][4] >= new_stop if side < 0
                        else rows[index][4] <= new_stop
                    )
                else:
                    new_stop_hit = (
                        rows[index][2] >= new_stop if side < 0
                        else rows[index][3] <= new_stop
                    )

                if new_stop_hit:
                    finish_position(index, new_stop, "breakeven_atau_trailing")
                elif target_hit:
                    finish_position(index, position["target"], "take_profit")
                elif cutoff_reached(rows[index][0]):
                    finish_position(index, rows[index][4], "penutupan_jadwal")
                elif int(params["maks_tahan_candle"]) > 0 and (
                    index - position["entry_index"] + 1
                    >= int(params["maks_tahan_candle"])
                ):
                    finish_position(index, rows[index][4], "maks_tahan_candle")
                else:
                    position["stop"] = new_stop

        if position is not None or index + 1 >= len(rows):
            continue
        score = score_for_mode(candle, mode)
        if abs(score) < float(params["min_skor"]):
            continue
        if sideways(candle, float(params["min_jarak_sma_atr"])):
            continue
        next_candle = rows[index + 1]
        if not in_session(next_candle[0]):
            continue
        atr = candle["atr"]
        if atr is None or atr <= 0 or spread > atr * float(params["spread_maks_atr_persen"]) / 100:
            continue
        side = 1 if score > 0 else -1
        entry = next_candle[1]
        stop_distance = atr * float(params["sl_atr"])
        position = {
            "side": side,
            "entry": entry,
            "entry_time": next_candle[0],
            "entry_index": index + 1,
            "risk": stop_distance,
            "atr": atr,
            "stop": entry - side * stop_distance,
            "target": entry + side * stop_distance * float(params["rr"]),
            "best": entry,
        }

    if position is not None:
        finish_position(len(rows) - 1, rows[-1][4], "akhir_data")

    wins = sum(1 for trade_item in trades if trade_item["hasil_R"] > 0)
    return_percent = (balance / starting_balance - 1) * 100
    return {
        "mode": mode,
        "tf": tf,
        "jumlah_transaksi": len(trades),
        "win_rate_persen": round(wins / len(trades) * 100, 2) if trades else 0,
        "rata_rata_R": round(sum(item["hasil_R"] for item in trades) / len(trades), 4) if trades else 0,
        "profit_factor": round(gross_profit / gross_loss, 4) if gross_loss else None,
        "max_drawdown_persen": round(max_drawdown, 4),
        "return_persen": round(return_percent, 4),
        "saldo_awal": round(starting_balance, 2),
        "saldo_akhir": round(balance, 2),
        "spread_dipakai": round(spread, 5),
        "peringatan": "sampel kecil: kurang dari 100 transaksi" if len(trades) < 100 else None,
        "transaksi": trades,
    }


@app.get("/api/backtest_v2")
def backtest_v2():
    mode = request.args.get("mode", "daytrade")
    try:
        params = request_params(mode)
        return jsonify(backtest_mode(mode, params))
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except (KeyError, TypeError, IndexError) as error:
        return jsonify({"error": "data candle tidak dapat diproses: " + str(error)}), 400


@app.get("/api/bandingkan")
def bandingkan():
    summary_fields = (
        "jumlah_transaksi", "win_rate_persen", "rata_rata_R",
        "profit_factor", "max_drawdown_persen", "return_persen", "peringatan",
    )
    output = {}
    for mode in ("scalping", "daytrade", "swing", "nekat"):
        try:
            result = backtest_mode(mode, mode_params(mode))
            item = {key: result[key] for key in summary_fields}
            pf = result["profit_factor"]
            item["layak"] = bool(
                pf is not None and pf > 1
                and result["rata_rata_R"] > 0
                and result["jumlah_transaksi"] >= 30
            )
            output[mode] = item
        except ValueError as error:
            output[mode] = {"error": str(error)}
    return jsonify(output)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)