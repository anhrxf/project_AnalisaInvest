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
    "bot_mode": "daytrade",
    "bot_mode_configured": False,
    "bot_reported_enabled": False,
    "bot_reported_mode": "daytrade",
}
TF_VALID = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
PRESET = {
    "global": {
        "risiko_persen": 0.25,
        "maks_rugi_harian_persen": 1,
        "maks_rugi_beruntun": 3,
        "maks_drawdown_persen": 5,
        "min_jarak_sma_atr": 0.3,
    },
    "scalping": {
        "tf": "M15", "min_skor": 3, "sl_atr": 1.5, "rr": 1.5,
        "breakeven_R": 1.0, "trailing_mulai_R": 1.0, "trailing_atr": 0.5,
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
    if mode not in ("scalping", "daytrade", "swing"):
        raise ValueError("mode harus scalping, daytrade, atau swing")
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

def sideways(candle, min_gap):
    atr = candle["atr"]
    if atr is None or atr <= 0:
        return True
    return abs(candle["sma20"] - candle["sma50"]) / atr < min_gap


@app.post("/ingest")
def ingest():
    d = request.get_json(force=True)
    off = int(d.get("offset", state["offset"]))
    state["offset"] = off
    if "tick" in d:
        t = d["tick"]
        state["tick"] = {**t, "time": int(t["time"]) - off}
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
        clean_positions.append(clean_position)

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
        if reported_mode in ("scalping", "daytrade", "swing")
        else "daytrade"
    )
    if not state["bot_mode_configured"]:
        state["bot_mode"] = state["bot_reported_mode"]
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
        mode = payload.get("mode", state["bot_mode"])
        if mode == "day_trade":
            mode = "daytrade"
        if mode not in ("scalping", "daytrade", "swing"):
            return jsonify({"error": "mode bot tidak valid"}), 400
        if payload["enabled"]:
            received_at = state["portfolio_received_at"]
            if (state["portfolio"] is None or time.time() - received_at > 15):
                state["bot_enabled"] = False
                return jsonify({"error": "menunggu koneksi EA akun demo"}), 409
        state["bot_enabled"] = payload["enabled"]
        state["bot_mode"] = mode
        state["bot_mode_configured"] = True

    received_at = state["portfolio_received_at"]
    portfolio_fresh = (
        state["portfolio"] is not None and time.time() - received_at <= 15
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

    def signal_score(item):
        return (
            (1 if item["sma20"] > item["sma50"] else -1)
            + (1 if item["close"] > item["sma50"] else -1)
            + (1 if item["macd_hist"] > 0 else -1)
            + (1 if item["rsi"] > 50 else -1)
        )

    score = signal_score(candle)
    minimum_score = params["min_skor"]
    signal = (
        "BUY" if score >= minimum_score
        else "SELL" if score <= -minimum_score
        else None
    )
    max_sma50_distance_atr = 3.0
    sma50_distance_atr = (
        abs(candle["close"] - candle["sma50"]) / candle["atr"]
        if candle["atr"] > 0 else None
    )
    distance_rejected = (
        sma50_distance_atr is None
        or sma50_distance_atr > max_sma50_distance_atr
    )
    spread = ask - bid
    timeframe_seconds = TF_SECONDS[tf]
    data_stale = time.time() - (int(candle["time"]) + timeframe_seconds) > 2 * timeframe_seconds
    reasons = [
        "SMA20 " + str(candle["sma20"])
        + (" di atas " if candle["sma20"] > candle["sma50"] else " di bawah atau sama dengan ")
        + "SMA50 " + str(candle["sma50"])
        + (" (bullish, +1)" if candle["sma20"] > candle["sma50"] else " (bearish, -1)"),
        "Close " + str(candle["close"])
        + (" di atas " if candle["close"] > candle["sma50"] else " di bawah atau sama dengan ")
        + "SMA50 " + str(candle["sma50"])
        + (" (bullish, +1)" if candle["close"] > candle["sma50"] else " (bearish, -1)"),
        "MACD histogram " + str(candle["macd_hist"])
        + (" di atas nol (bullish, +1)" if candle["macd_hist"] > 0
           else " di bawah atau sama dengan nol (bearish, -1)"),
        "RSI " + str(candle["rsi"])
        + (" di atas 50 (bullish, +1)" if candle["rsi"] > 50
           else " di bawah atau sama dengan 50 (bearish, -1)"),
    ]
    if signal is None:
        reasons.append("belum ada entry: skor " + str(score)
                       + " belum mencapai ambang ±" + str(minimum_score))
    if distance_rejected:
        if sma50_distance_atr is None:
            reasons.append("entry ditolak: ATR tidak valid untuk mengukur jarak dari SMA50")
        else:
            reasons.append(
                "entry ditolak agar tidak mengejar harga: close "
                + str(candle["close"]) + " berjarak "
                + str(round(sma50_distance_atr, 2))
                + " ATR dari SMA50 (batas "
                + str(max_sma50_distance_atr) + " ATR)"
            )
        signal = None
    elif signal is not None:
        reasons.append("arah " + signal + " dipilih karena skor "
                       + str(score) + " mencapai ambang ±" + str(minimum_score))

    if signal is not None and sideways(candle, params["min_jarak_sma_atr"]):
        gap = abs(candle["sma20"] - candle["sma50"]) / candle["atr"]
        reasons.append(
            "entry ditolak: pasar sideways, jarak SMA20-SMA50 "
            + str(round(gap, 2)) + " ATR (minimal "
            + str(params["min_jarak_sma_atr"]) + " ATR)"
        )
        signal = None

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
        return start <= hour < end if start < end else hour >= start or hour < end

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
        score = (
            (1 if candle["sma20"] > candle["sma50"] else -1)
            + (1 if candle["close"] > candle["sma50"] else -1)
            + (1 if candle["macd_hist"] > 0 else -1)
            + (1 if candle["rsi"] > 50 else -1)
        )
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
    for mode in ("scalping", "daytrade", "swing"):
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
    app.run(host="127.0.0.1", port=5000, debug=True)