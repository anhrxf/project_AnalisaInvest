import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(root, "web");
const symbolPattern = /^[A-Z0-9._-]{1,16}$/;
const timeframes = new Set(["M1", "M5", "M15", "M30", "H1", "H4", "D1"]);
const port = Number.parseInt(process.env.PORT ?? "8000", 10);
const host = process.env.HOST ?? "127.0.0.1";
const flaskUrl = process.env.FLASK_URL ?? "http://127.0.0.1:5000";

const config = {
  symbol: (process.env.MT5_SYMBOL ?? "XAUUSD").trim().toUpperCase(),
  timeframe: "H1",
  bars: 500,
};
let latestMarket = null;
let lastUpdate = null;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    ...corsHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

function readRawBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 5_000_000) {
        reject(new Error("Payload melebihi batas 5 MB."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function readJsonBody(request) {
  const raw = await readRawBody(request);
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Body request harus berupa JSON valid.");
  }
}

function validateMarket(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "Payload data pasar tidak valid.";
  }
  if (!symbolPattern.test(String(data.symbol ?? ""))) return "Simbol XAU tidak valid.";
  if (!timeframes.has(data.timeframe)) return "Timeframe tidak dikenal.";
  if (!Array.isArray(data.candles) || data.candles.length === 0 || data.candles.length > 5000) {
    return "Data candle tidak valid atau kosong.";
  }
  for (const candle of data.candles) {
    if (!candle || !["open", "high", "low", "close", "volume"].every(
      (field) => Number.isFinite(Number(candle[field])),
    )) {
      return "Data candle mengandung nilai tidak valid.";
    }
  }
  if (!data.tick || !data.indicators) return "Quote atau indikator tidak tersedia.";
  return null;
}

// Teruskan data dari XauBridge (/mt5/data) ke Flask (/ingest) agar server.py juga mendapat suplai data
async function forwardMarketToFlask(body) {
  try {
    const offset = Number.isFinite(Number(body.offset)) ? Number(body.offset) : 0;
    const rows = body.candles.map((c) => [
      Number(c.time ?? Math.floor(Date.now() / 1000)),
      Number(c.open),
      Number(c.high),
      Number(c.low),
      Number(c.close),
      Number(c.volume),
    ]);
    const payload = {
      offset,
      tf: body.timeframe,
      tick: {
        bid: Number(body.tick.bid),
        ask: Number(body.tick.ask),
        time: Number(body.tick.time ?? Math.floor(Date.now() / 1000)),
      },
      candles: rows,
    };
    await fetch(`${flaskUrl}/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // Abaikan jika server.py belum dinyalakan
  }
}

// Proxy otomatis untuk /api/* dan /ingest* menuju server.py (port 5000)
async function proxyToFlask(request, response, url) {
  try {
    const target = `${flaskUrl}${url.pathname}${url.search}`;
    const headers = { "Content-Type": request.headers["content-type"] ?? "application/json" };
    const options = { method: request.method, headers };
    if (request.method !== "GET" && request.method !== "HEAD") {
      options.body = await readRawBody(request);
    }
    const upstream = await fetch(target, options);
    const buffer = Buffer.from(await upstream.arrayBuffer());
    response.writeHead(upstream.status, {
      ...corsHeaders,
      "Content-Type": upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": buffer.length,
    });
    response.end(buffer);
  } catch (error) {
    sendJson(response, 502, {
      error: `Gagal menghubungi server Python Flask di ${flaskUrl}. Pastikan 'python server.py' sudah berjalan.`,
      detail: error.message,
    });
  }
}

async function handleMt5(request, response, url) {
  if (url.pathname === "/mt5/config" && request.method === "GET") {
    sendJson(response, 200, config);
    return;
  }
  if (url.pathname === "/mt5/config" && request.method === "POST") {
    const body = await readJsonBody(request);
    if (!timeframes.has(body.timeframe)) {
      sendJson(response, 400, { error: "Timeframe tidak valid." });
      return;
    }
    config.timeframe = body.timeframe;
    sendJson(response, 200, { ok: true, ...config });
    return;
  }
  if (url.pathname === "/mt5/data" && request.method === "POST") {
    const body = await readJsonBody(request);
    const validationError = validateMarket(body);
    if (validationError) {
      sendJson(response, 400, { error: validationError });
      return;
    }
    if (body.symbol.toUpperCase() !== config.symbol) {
      sendJson(response, 409, {
        error: `EA mengirim ${body.symbol}, sedangkan MT5_SYMBOL yang diminta adalah ${config.symbol}.`,
      });
      return;
    }
    latestMarket = body;
    lastUpdate = new Date().toISOString();
    forwardMarketToFlask(body);
    sendJson(response, 200, { ok: true, received_at: lastUpdate });
    return;
  }
  if (url.pathname === "/mt5/market" && request.method === "GET") {
    if (!latestMarket) {
      sendJson(response, 503, {
        error: "Belum menerima data dari EA XAU. Pasang/jalankan XAU Bridge EA di MetaTrader 5 dan izinkan WebRequest ke localhost.",
      });
      return;
    }
    const ageMs = Date.now() - Date.parse(lastUpdate);
    if (ageMs > 30_000) {
      sendJson(response, 503, {
        error: "Data MT5 kedaluwarsa. Pastikan XAU Bridge EA tetap aktif dan AutoTrading diizinkan.",
        last_update: lastUpdate,
      });
      return;
    }
    sendJson(response, 200, { ...latestMarket, as_of: lastUpdate });
    return;
  }
  if (url.pathname.startsWith("/mt5/")) {
    sendJson(response, 404, { error: "Endpoint MT5 tidak ditemukan." });
    return;
  }
  sendJson(response, 405, { error: "Metode tidak didukung." });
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
  if (!filePath.startsWith(`${webRoot}${path.sep}`) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    sendJson(response, 404, { error: "File tidak ditemukan." });
    return;
  }
  const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
  };
  response.writeHead(200, {
    ...corsHeaders,
    "Content-Type": contentTypes[path.extname(filePath)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(filePath).pipe(response);
}

const server = createServer(async (request, response) => {
  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders);
    response.end();
    return;
  }
  const url = new URL(request.url ?? "/", `http://${host}:${port}`);
  try {
    if (url.pathname.startsWith("/mt5/")) {
      await handleMt5(request, response, url);
    } else if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ingest")) {
      await proxyToFlask(request, response, url);
    } else if (request.method === "GET") {
      serveStatic(response, url.pathname);
    } else {
      sendJson(response, 405, { error: "Metode tidak didukung." });
    }
  } catch (error) {
    if (!response.headersSent) {
      sendJson(response, 400, { error: error.message || "Request tidak valid." });
    }
  }
});

server.listen(port, host, () => {
  console.log(`XAU Terminal tersedia di http://${host}:${port}`);
  console.log(`Proxy API Flask aktif menuju ${flaskUrl}`);
});