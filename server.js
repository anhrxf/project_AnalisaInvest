import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(root, "web");
const apiRoot = "https://api.goapi.io/stock/idx";
const symbolPattern = /^[A-Z0-9.]{1,10}$/;
const port = Number.parseInt(process.env.PORT ?? "8000", 10);
const host = process.env.HOST ?? "127.0.0.1";

class ProviderError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function fetchProvider(endpoint) {
  const apiKey = process.env.GOAPI_KEY?.trim();
  if (!apiKey) {
    throw new ProviderError(
      "GOAPI_KEY belum diatur. Atur environment variable tersebut sebelum menjalankan aplikasi.",
      503,
    );
  }

  const url = new URL(`${apiRoot}/${endpoint}`);
  url.searchParams.set("api_key", apiKey);
  let response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "AnalisaInvest/1.0",
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ProviderError("Tidak dapat terhubung ke GoAPI.", 502);
  }

  if (response.status === 401 || response.status === 403) {
    throw new ProviderError(
      "GoAPI menolak akses. Periksa API key, paket, dan izin endpoint.",
      502,
    );
  }
  if (!response.ok) {
    throw new ProviderError(`GoAPI mengembalikan HTTP ${response.status}.`, 502);
  }
  try {
    return await response.json();
  } catch {
    throw new ProviderError("GoAPI mengirim respons yang bukan JSON valid.", 502);
  }
}

function hasSymbol(row) {
  return ["symbol", "ticker", "code", "stock_code", "company_code"].some(
    (key) => row[key] !== undefined && row[key] !== null,
  );
}

function extractRows(payload) {
  if (Array.isArray(payload)) {
    return payload.filter(
      (row) => row !== null && typeof row === "object" && !Array.isArray(row),
    );
  }
  if (!payload || typeof payload !== "object") return [];

  for (const key of ["data", "results", "companies", "prices", "items", "result"]) {
    const child = payload[key];
    if (Array.isArray(child) || (child && typeof child === "object")) {
      const rows = extractRows(child);
      if (rows.length) return rows;
    }
  }
  if (hasSymbol(payload)) return [payload];

  return Object.entries(payload)
    .filter(([, value]) => value && typeof value === "object" && !Array.isArray(value))
    .map(([key, value]) => {
      if (!hasSymbol(value) && symbolPattern.test(key.toUpperCase())) {
        return { ...value, symbol: key.toUpperCase() };
      }
      return value;
    });
}

function fieldValue(row, ...keys) {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return null;
}

function numeric(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  const result = Number(String(value).replaceAll(",", ""));
  return Number.isFinite(result) ? result : null;
}

function normalizeSymbol(row) {
  const value = fieldValue(row, "symbol", "ticker", "code", "stock_code", "company_code");
  if (value === null) return null;
  const symbol = String(value).trim().toUpperCase();
  return symbolPattern.test(symbol) ? symbol : null;
}

function normalizeCompanies(payload) {
  const companies = extractRows(payload)
    .map((row) => {
      const symbol = normalizeSymbol(row);
      if (!symbol) return null;
      return {
        symbol,
        name: fieldValue(row, "name", "company_name", "company", "issuer") ?? symbol,
        sector: fieldValue(row, "sector", "industry"),
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.symbol.localeCompare(right.symbol));
  if (!companies.length) {
    throw new ProviderError("Format daftar saham dari GoAPI tidak dikenali atau kosong.");
  }
  return companies;
}

function normalizePrices(payload) {
  const optionalFields = {
    openPrice: ["open_price", "open", "opening_price"],
    lowPrice: ["low_price", "low", "lowest_price"],
    highPrice: ["high_price", "high", "highest_price"],
    weekReturn1: ["week_return_1", "weekly_return", "week_return"],
    nearHigh52w: ["near_high_52w", "near_high_52w_pct"],
    priceMA5: ["price_ma5", "sma5", "ma5"],
    priceMA20: ["price_ma20", "sma20", "ma20"],
    priceMA50: ["price_ma50", "sma50", "ma50"],
    priceMA200: ["price_ma200", "sma200", "ma200"],
    volumeMA5: ["volume_ma5", "vol_ma5"],
    volumeMA20: ["volume_ma20", "vol_ma20"],
    volumeChange1d: ["volume_change_1d", "volume_change_pct"],
    value: ["traded_value", "transaction_value", "turnover", "value"],
    valueMA5: ["value_ma5", "turnover_ma5"],
    valueMA20: ["value_ma20", "turnover_ma20"],
    frequency: ["frequency", "trade_frequency", "transaction_count"],
    rsi14: ["rsi14", "rsi_14"],
    macd12_26: ["macd12_26", "macd"],
    relativeStrength: ["relative_strength", "relative_strength_index"],
    bandarValue: ["bandar_value"],
    bandarValueMA20: ["bandar_value_ma20"],
    bandarAccumDist: ["bandar_accum_dist", "bandar_accumulation_distribution"],
    foreignFlow: ["foreign_flow"],
    foreignFlowMA20: ["foreign_flow_ma20"],
    netForeignBuySell: ["net_foreign_buy_sell", "net_foreign"],
    roe_ttm: ["roe_ttm", "roe"],
    netProfitMargin_ttm: ["net_profit_margin_ttm", "net_profit_margin"],
    marketCap: ["market_cap", "marketcap"],
    pbv: ["pbv", "price_to_book"],
  };
  const prices = extractRows(payload)
    .map((row) => {
      const symbol = normalizeSymbol(row);
      if (!symbol) return null;
      const price = {
        symbol,
        price: numeric(fieldValue(row, "price", "last_price", "current_price", "close", "last")),
        change: numeric(fieldValue(row, "change", "price_change", "change_value")),
        change_pct: numeric(
          fieldValue(row, "change_pct", "change_percent", "percent_change", "percentage"),
        ),
        volume: numeric(fieldValue(row, "volume", "traded_volume", "total_volume")),
        quote_time: fieldValue(row, "timestamp", "time", "updated_at", "date"),
      };
      for (const [field, keys] of Object.entries(optionalFields)) {
        price[field] = numeric(fieldValue(row, ...keys));
      }
      return price;
    })
    .filter(Boolean);
  if (!prices.length) {
    throw new ProviderError("Format data harga dari GoAPI tidak dikenali atau kosong.");
  }
  return prices;
}

function movingAverage(values, period) {
  if (values.length < period) return null;
  const recent = values.slice(-period);
  return recent.reduce((sum, value) => sum + value, 0) / period;
}

function calculateRsi(values, period = 14) {
  if (values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let index = values.length - period; index < values.length; index += 1) {
    const change = values[index] - values[index - 1];
    gains += Math.max(change, 0);
    losses += Math.max(-change, 0);
  }
  gains /= period;
  losses /= period;
  if (losses === 0) return gains === 0 ? 50 : 100;
  return 100 - 100 / (1 + gains / losses);
}

function exponentialMovingAverage(values, period) {
  if (values.length < period) return [];
  const result = [values.slice(0, period).reduce((sum, value) => sum + value, 0) / period];
  const multiplier = 2 / (period + 1);
  for (const value of values.slice(period)) {
    result.push((value - result.at(-1)) * multiplier + result.at(-1));
  }
  return result;
}

function calculateIndicators(closes) {
  const sma20 = movingAverage(closes, 20);
  const sma50 = movingAverage(closes, 50);
  let macd = null;
  let macdSignal = null;
  if (closes.length >= 35) {
    const fast = exponentialMovingAverage(closes, 12);
    const slow = exponentialMovingAverage(closes, 26);
    const macdValues = slow.map((value, index) => fast[index + 14] - value);
    macd = macdValues.at(-1);
    const signalValues = exponentialMovingAverage(macdValues, 9);
    if (signalValues.length) macdSignal = signalValues.at(-1);
  }

  const returns = [];
  for (let index = Math.max(1, closes.length - 20); index < closes.length; index += 1) {
    const previous = closes[index - 1];
    if (previous) returns.push((closes[index] - previous) / previous);
  }
  let volatility = null;
  if (returns.length > 1) {
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance =
      returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
    volatility = Math.sqrt(variance) * Math.sqrt(252) * 100;
  }

  return {
    sma20,
    sma50,
    rsi14: calculateRsi(closes),
    macd,
    macd_signal: macdSignal,
    volatility_annual_pct: volatility,
    history_count: closes.length,
  };
}

function normalizeHistory(payload) {
  const candles = extractRows(payload)
    .map((row) => {
      const close = numeric(fieldValue(row, "close", "closing_price", "price", "last"));
      if (close === null) return null;
      return {
        date: fieldValue(row, "date", "timestamp", "time"),
        open: numeric(fieldValue(row, "open", "opening_price")),
        high: numeric(fieldValue(row, "high", "highest_price")),
        low: numeric(fieldValue(row, "low", "lowest_price")),
        close,
        volume: numeric(fieldValue(row, "volume", "traded_volume")),
      };
    })
    .filter(Boolean)
    .sort((left, right) => String(left.date ?? "").localeCompare(String(right.date ?? "")));
  if (!candles.length) {
    throw new ProviderError("Format data historis dari GoAPI tidak dikenali atau kosong.");
  }
  return candles;
}

function buildAnalysis(symbol, profilePayload, historyPayload) {
  const candles = normalizeHistory(historyPayload);
  const closes = candles.map((candle) => candle.close);
  const indicators = calculateIndicators(closes);
  const { sma20, sma50, rsi14, macd, macd_signal: macdSignal } = indicators;
  const conditions = [
    sma20 !== null && sma50 !== null && closes.at(-1) > sma20 && sma20 > sma50,
    rsi14 !== null && rsi14 >= 40 && rsi14 <= 65,
    macd !== null && macdSignal !== null && macd > macdSignal,
  ];
  const passed = conditions.filter(Boolean).length;
  const signal = passed === conditions.length ? "bullish" : passed ? "watch" : "caution";
  const summary =
    signal === "bullish"
      ? "Tren dan momentum historis memenuhi kriteria teknikal positif."
      : signal === "watch"
        ? "Sinyal teknikal bercampur; tunggu konfirmasi sebelum mengambil keputusan."
        : "Kriteria teknikal positif belum terpenuhi.";
  const profile = extractRows(profilePayload)[0] ?? {};

  return {
    symbol,
    name: fieldValue(profile, "name", "company_name", "company") ?? symbol,
    sector: fieldValue(profile, "sector", "industry"),
    indicators,
    signal,
    summary,
    candles: candles.slice(-180),
    as_of: new Date().toISOString(),
  };
}

async function handleApi(request, response, url) {
  if (request.method !== "GET") {
    sendJson(response, 405, { error: "Metode tidak didukung." });
    return;
  }
  if (url.pathname === "/api/companies") {
    sendJson(response, 200, {
      companies: normalizeCompanies(await fetchProvider("companies")),
      source: "GoAPI",
      as_of: new Date().toISOString(),
    });
    return;
  }
  if (url.pathname === "/api/prices") {
    sendJson(response, 200, {
      prices: normalizePrices(await fetchProvider("prices")),
      source: "GoAPI",
      as_of: new Date().toISOString(),
    });
    return;
  }
  if (url.pathname === "/api/analysis") {
    const symbol = (url.searchParams.get("symbol") ?? "").trim().toUpperCase();
    if (!symbolPattern.test(symbol)) {
      sendJson(response, 400, { error: "Kode saham tidak valid." });
      return;
    }
    const encodedSymbol = encodeURIComponent(symbol);
    const [profile, history] = await Promise.all([
      fetchProvider(`${encodedSymbol}/profile`),
      fetchProvider(`${encodedSymbol}/historical`),
    ]);
    sendJson(response, 200, buildAnalysis(symbol, profile, history));
    return;
  }
  sendJson(response, 404, { error: "Endpoint tidak ditemukan." });
}

function serveStatic(response, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(response, 400, { error: "Path tidak valid." });
    return;
  }
  const relativePath = decodedPath === "/" ? "index.html" : decodedPath.slice(1);
  const filePath = path.resolve(webRoot, relativePath);
  if (!filePath.startsWith(`${webRoot}${path.sep}`) || !existsSync(filePath)) {
    sendJson(response, 404, { error: "File tidak ditemukan." });
    return;
  }
  if (!statSync(filePath).isFile()) {
    sendJson(response, 404, { error: "File tidak ditemukan." });
    return;
  }
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
  };
  response.writeHead(200, {
    "Content-Type": contentTypes[path.extname(filePath)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(filePath).pipe(response);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${host}:${port}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(request, response, url);
    } else if (request.method === "GET") {
      serveStatic(response, url.pathname);
    } else {
      sendJson(response, 405, { error: "Metode tidak didukung." });
    }
  } catch (error) {
    if (error instanceof ProviderError) {
      sendJson(response, error.status, { error: error.message });
      return;
    }
    console.error("Permintaan gagal:", error.message);
    sendJson(response, 500, { error: "Terjadi kesalahan internal." });
  }
});

server.listen(port, host, () => {
  console.log(`AnalisaInvest berjalan di http://${host}:${port}`);
  console.log(
    process.env.GOAPI_KEY
      ? "GOAPI_KEY tersedia; aplikasi siap meminta data GoAPI."
      : "GOAPI_KEY belum diatur; endpoint data akan memberi pesan konfigurasi.",
  );
});
