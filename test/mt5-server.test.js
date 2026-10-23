import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createTcpServer } from "node:net";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
let app;
let baseUrl;

before(async () => {
  const portProbe = createTcpServer();
  await new Promise((resolve, reject) => {
    portProbe.once("error", reject);
    portProbe.listen(0, "127.0.0.1", resolve);
  });
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => {
    portProbe.close((error) => (error ? reject(error) : resolve()));
  });

  baseUrl = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), MT5_SYMBOL: "XAUUSD" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Node server start timeout")), 5000);
    app.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("XAU Terminal tersedia")) {
        clearTimeout(timeout);
        resolve();
      }
    });
    app.once("error", reject);
    app.once("exit", (code) => reject(new Error(`Node server exited: ${code}`)));
  });
});

after(() => {
  app?.kill();
});

test("serves XAU terminal and reports missing EA data clearly", async () => {
  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /XAUUSD/);

  const market = await fetch(`${baseUrl}/mt5/market`);
  assert.equal(market.status, 503);
  assert.match((await market.json()).error, /XAU Bridge EA/);
});

test("accepts timeframe changes and displays data posted by the MT5 EA", async () => {
  const configResponse = await fetch(`${baseUrl}/mt5/config`);
  assert.deepEqual(await configResponse.json(), {
    symbol: "XAUUSD",
    timeframe: "H1",
    bars: 500,
  });

  const timeframeResponse = await fetch(`${baseUrl}/mt5/config`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ timeframe: "M15" }),
  });
  assert.equal(timeframeResponse.status, 200);

  const payload = {
    symbol: "XAUUSD",
    timeframe: "M15",
    digits: 2,
    point: 0.01,
    contract_size: 100,
    currency: "USD",
    tick: { bid: 2700.1, ask: 2700.3, time: Date.now() },
    candle: { time: Date.now(), open: 2699, high: 2701, low: 2698, close: 2700, volume: 1234 },
    indicators: { sma20: 2699, sma50: 2698, rsi14: 55, atr14: 4, macd: 1, macd_signal: 0.5, history_count: 500 },
    signal: "bullish",
    candles: [{ time: Date.now(), open: 2699, high: 2701, low: 2698, close: 2700, volume: 1234 }],
  };
  const postResponse = await fetch(`${baseUrl}/mt5/data`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(postResponse.status, 200);

  const marketResponse = await fetch(`${baseUrl}/mt5/market`);
  assert.equal(marketResponse.status, 200);
  const market = await marketResponse.json();
  assert.equal(market.symbol, "XAUUSD");
  assert.equal(market.timeframe, "M15");
  assert.equal(market.tick.bid, 2700.1);
  assert.equal(market.indicators.rsi14, 55);
});
