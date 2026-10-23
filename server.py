from flask import Flask, request, jsonify
from flask_cors import CORS
import math
import time

app = Flask(__name__)
CORS(app)

state = {
    "tick": None,
    "offset": 0,
    "candles": {},
    "portfolio": None,
    "portfolio_received_at": 0.0,
    "bot_enabled": False,
    "bot_reported_enabled": False,
}
TF_VALID = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"]


@app.post("/ingest")
def ingest():
    d = request.get_json(force=True)
    off = int(d.get("offset", state["offset"]))
    state["offset"] = off
    if "tick" in d:
        t = d["tick"]
        t["time_utc"] = t["time"] - off
        state["tick"] = t
    if "candles" in d and d.get("tf") in TF_VALID:
        # waktu candle diubah dari waktu server broker ke UTC (epoch detik)
        state["candles"][d["tf"]] = [[c[0] - off] + c[1:] for c in d["candles"]]
    return "ok"


# ---------- fungsi indikator (Python murni) ----------

def sma(vals, n):
    out, s = [None] * len(vals), 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def ema(vals, alpha, start=0):
    out, prev = [None] * len(vals), None
    for i in range(start, len(vals)):
        prev = vals[i] if prev is None else alpha * vals[i] + (1 - alpha) * prev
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

    # RSI 14 (Wilder)
    up, dn = [0.0] * n, [0.0] * n
    for i in range(1, n):
        d = c[i] - c[i - 1]
        up[i], dn[i] = max(d, 0.0), max(-d, 0.0)
    up_s = ema(up, 1 / 14, start=1)
    dn_s = ema(dn, 1 / 14, start=1)
    rsi = [None] * n
    for i in range(1, n):
        if dn_s[i] == 0:
            rsi[i] = 100.0 if up_s[i] > 0 else 50.0
        else:
            rsi[i] = 100 - 100 / (1 + up_s[i] / dn_s[i])

    # ATR 14 (Wilder)
    tr = [h[0] - l[0]] + [
        max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])) for i in range(1, n)
    ]
    atr = ema(tr, 1 / 14)

    # MACD 12/26/9
    e12, e26 = ema(c, 2 / 13), ema(c, 2 / 27)
    macd = [a - b for a, b in zip(e12, e26)]
    sig = ema(macd, 2 / 10)
    hist = [a - b for a, b in zip(macd, sig)]

    def r2(x):
        return None if x is None else round(x, 2)

    return [
        {
            "time": t[i], "open": o[i], "high": h[i], "low": l[i], "close": c[i],
            "vol": rows[i][5], "sma20": r2(sma20[i]), "sma50": r2(sma50[i]),
            "rsi": r2(rsi[i]), "atr": r2(atr[i]), "macd": r2(macd[i]),
            "macd_signal": r2(sig[i]), "macd_hist": r2(hist[i]),
        }
        for i in range(n)
    ]


# ---------- endpoint ----------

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


@app.post("/ingest/portfolio")
def ingest_portfolio():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": "payload portofolio tidak valid"}), 400
    if payload.get("is_demo") is not True:
        state["bot_enabled"] = False
        state["bot_reported_enabled"] = False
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
        clean_positions.append(clean_position)

    state["portfolio"] = {
        **account,
        "currency": str(payload.get("currency", ""))[:12],
        "positions": clean_positions,
    }
    state["portfolio_received_at"] = time.time()
    state["bot_reported_enabled"] = payload.get("bot_enabled") is True
    return jsonify({"status": "ok"})


@app.get("/api/portfolio")
def portfolio():
    received_at = state["portfolio_received_at"]
    if state["portfolio"] is None or time.time() - received_at > 15:
        return jsonify({"error": "menunggu data portofolio EA demo"}), 503
    return jsonify({
        **state["portfolio"],
        "is_demo": True,
        "updated_at": received_at,
    })


@app.route("/api/bot", methods=["GET", "POST"])
def bot_control():
    if request.method == "POST":
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or not isinstance(payload.get("enabled"), bool):
            return jsonify({"error": "field enabled boolean wajib diisi"}), 400
        if payload["enabled"]:
            received_at = state["portfolio_received_at"]
            if (state["portfolio"] is None or time.time() - received_at > 15):
                state["bot_enabled"] = False
                return jsonify({"error": "menunggu koneksi EA akun demo"}), 409
        state["bot_enabled"] = payload["enabled"]

    received_at = state["portfolio_received_at"]
    portfolio_fresh = (
        state["portfolio"] is not None and time.time() - received_at <= 15
    )
    return jsonify({
        "enabled": state["bot_enabled"],
        "applied": state["bot_reported_enabled"],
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
    x = data[-2]  # candle terakhir yang sudah tertutup
    skor = (
        (1 if x["sma20"] > x["sma50"] else -1)
        + (1 if x["close"] > x["sma50"] else -1)
        + (1 if x["macd_hist"] > 0 else -1)
        + (1 if x["rsi"] > 50 else -1)
    )
    tren = "Bullish" if skor >= 2 else "Bearish" if skor <= -2 else "Netral"
    return jsonify({
        "tf": tf, "tren": tren, "skor": skor,
        "dasar": "candle tertutup terakhir",
        "terakhir": x, "data": data,
    })


@app.get("/api/sinyal")
def sinyal():
    tf = request.args.get("tf", "H1")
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

    score = (
        (1 if candle["sma20"] > candle["sma50"] else -1)
        + (1 if candle["close"] > candle["sma50"] else -1)
        + (1 if candle["macd_hist"] > 0 else -1)
        + (1 if candle["rsi"] > 50 else -1)
    )
    signal = "BUY" if score >= 2 else "SELL" if score <= -2 else None
    spread = ask - bid
    timeframe_seconds = {
        "M1": 60, "M5": 300, "M15": 900, "M30": 1800,
        "H1": 3600, "H4": 14400, "D1": 86400,
    }[tf]
    data_stale = time.time() - (int(candle["time"]) + timeframe_seconds) > 2 * timeframe_seconds

    return jsonify({
        "tf": tf,
        "sinyal_baru": signal,
        "atr": candle["atr"],
        "spread": spread,
        "waktu_candle_tertutup": candle["time"],
        "data_basi": data_stale,
        "skor": score,
    })


@app.get("/api/backtest")
def backtest():
    tf = request.args.get("tf", "H1")
    fast = int(request.args.get("fast", 20))
    slow = int(request.args.get("slow", 50))
    rows = state["candles"].get(tf)
    if not rows or len(rows) < slow + 30:
        return jsonify({"error": "data belum cukup"}), 400

    rows = rows[:-1]  # buang candle berjalan
    close = [r[4] for r in rows]
    op = [r[1] for r in rows]
    f, s = sma(close, fast), sma(close, slow)

    tk = state["tick"]
    spread = (tk["ask"] - tk["bid"]) if tk else 0.4

    hasil, pos, entry = [], 0, 0.0
    for i in range(slow, len(rows) - 1):
        sinyal = 1 if f[i] > s[i] else -1
        if sinyal != pos:
            px = op[i + 1]  # eksekusi di open candle berikutnya
            if pos != 0:
                hasil.append(pos * (px - entry) - spread)  # biaya spread per transaksi
            pos, entry = sinyal, px

    if not hasil:
        return jsonify({"error": "belum ada transaksi selesai pada data ini"}), 400

    menang = sum(x for x in hasil if x > 0)
    kalah = -sum(x for x in hasil if x < 0)
    kum, puncak, mdd = 0.0, 0.0, 0.0
    for x in hasil:
        kum += x
        puncak = max(puncak, kum)
        mdd = max(mdd, puncak - kum)

    return jsonify({
        "tf": tf, "fast": fast, "slow": slow,
        "spread_dipakai": round(spread, 2),
        "jumlah_transaksi": len(hasil),
        "win_rate_persen": round(sum(1 for x in hasil if x > 0) / len(hasil) * 100, 1),
        "total_usd_per_0.01_lot": round(sum(hasil), 2),
        "profit_factor": round(menang / kalah, 2) if kalah > 0 else None,
        "max_drawdown_usd_per_0.01_lot": round(mdd, 2),
        "catatan": "asumsi kontrak 100 oz; 1.00 pergerakan harga = 1 USD per 0.01 lot",
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000)