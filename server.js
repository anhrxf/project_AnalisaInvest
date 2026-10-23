import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(root, "web");
const symbolPattern = /^[A-Z0-9.]{1,10}$/;
const timeframes = new Set(["M1", "M5", "M15", "M30", "H1", "H4", "D1"]);
const port = Number.parseInt(process.env.PORT ?? "8000", 10);
const host = process.env.HOST ?? "127.0.0.1";
const config = {
  symbol: (process.env.MT5_SYMBOL ?? "XAUUSD").trim().toUpperCase(),
  timeframe: "H1",
  bars: 500,
};
let latestMarket = null;
let lastUpdate = null;

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2_000_000) {
        reject(new Error("Payload melebihi batas 2 MB."));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Body request harus berupa JSON valid."));
      }
    });
    request.on("error", reject);
  });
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
    if (url.pathname.startsWith("/mt5/")) {
      await handleMt5(request, response, url);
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
  console.log(`Menunggu data dari XAU Bridge EA untuk ${config.symbol}.`);
});
