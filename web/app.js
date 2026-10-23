const state = {
  bars: 500,
  candles: [],
  indicators: null,
  tick: null,
  positions: [],
  tickRequestInProgress: false,
  portfolioConnected: false,
  botEnabled: false,
  botMode: "daytrade",
  strategySignal: null,
  strategyIndicators: null,
  contractSize: null,
  botApplied: false,
  botRequestInProgress: false,
  digits: 2,
};

let tfAktif = "H1";
let candleRequestId = 0;
const chartView = { bars: 60, fromLatest: 0, priceScale: 1 };
let chartDrag = null;

const elements = {
  status: document.querySelector("#market-status"),
  statusDot: document.querySelector("#status-dot"),
  terminalName: document.querySelector("#terminal-name"),
  brokerName: document.querySelector("#broker-name"),
  lastPrice: document.querySelector("#last-price"),
  priceChange: document.querySelector("#price-change"),
  bid: document.querySelector("#bid-price"),
  ask: document.querySelector("#ask-price"),
  spread: document.querySelector("#spread-value"),
  high: document.querySelector("#high-price"),
  low: document.querySelector("#low-price"),
  chart: document.querySelector("#chart-wrap"),
  chartSymbol: document.querySelector("#chart-symbol"),
  chartTimeLabel: document.querySelector("#chart-time-label"),
  historyLabel: document.querySelector("#history-label"),
  updatedAt: document.querySelector("#updated-at"),
  sma20: document.querySelector("#sma20-value"),
  sma50: document.querySelector("#sma50-value"),
  rsi: document.querySelector("#rsi-value"),
  rsiState: document.querySelector("#rsi-state"),
  atr: document.querySelector("#atr-value"),
  macd: document.querySelector("#macd-value"),
  macdSignal: document.querySelector("#macd-signal-value"),
  trendBadge: document.querySelector("#trend-badge"),
  trendTitle: document.querySelector("#trend-title"),
  trendDescription: document.querySelector("#trend-description"),
  digits: document.querySelector("#symbol-digits"),
  point: document.querySelector("#symbol-point"),
  contractSize: document.querySelector("#contract-size"),
  currency: document.querySelector("#currency"),
  connectionMessage: document.querySelector("#connection-message"),
  portfolioConnection: document.querySelector("#portfolio-connection"),
  portfolioBalance: document.querySelector("#portfolio-balance"),
  portfolioEquity: document.querySelector("#portfolio-equity"),
  portfolioMargin: document.querySelector("#portfolio-margin"),
  portfolioFreeMargin: document.querySelector("#portfolio-free-margin"),
  positionsCount: document.querySelector("#positions-count"),
  portfolioPositions: document.querySelector("#portfolio-positions"),
  botStatus: document.querySelector("#bot-status"),
  botToggle: document.querySelector("#bot-toggle"),
  botMode: document.querySelector("#bot-mode"),
  botMessage: document.querySelector("#bot-message"),
  watchBid: document.querySelector("#watch-bid"),
  watchAsk: document.querySelector("#watch-ask"),
  watchSpread: document.querySelector("#watch-spread"),
  watchHigh: document.querySelector("#watch-high"),
  watchLow: document.querySelector("#watch-low"),
  watchConnection: document.querySelector("#watch-connection"),
  watchUpdated: document.querySelector("#watch-updated"),
  footerStatusDot: document.querySelector("#footer-status-dot"),
  footerStatus: document.querySelector("#footer-status"),
  footerTimeframe: document.querySelector("#footer-timeframe"),
};

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return "—";
  }
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number(value));
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

function setConnection(message, connected = false) {
  elements.status.textContent = connected ? "MetaTrader 5 terhubung" : "MetaTrader 5 tidak tersedia";
  elements.statusDot.classList.toggle("offline", !connected);
  elements.footerStatusDot.classList.toggle("offline", !connected);
  elements.footerStatus.textContent = connected ? "Koneksi aktif" : "Tidak ada koneksi";
  elements.watchConnection.textContent = connected ? "Terhubung" : "Menunggu feed";
  elements.watchUpdated.textContent = connected ? formatTimestamp(Date.now()) : "Belum diperbarui";
  elements.connectionMessage.textContent = message;
}

function timestampMilliseconds(value) {
  const timestamp = typeof value === "number" ? value : Number(value);
  if (Number.isFinite(timestamp)) {
    return timestamp < 1_000_000_000_000 ? timestamp * 1_000 : timestamp;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? NaN : parsed;
}

function calculateIndicators(candles) {
  const closes = candles.map((candle) => candle.close);
  const average = (values) => values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;
  const sma = (period) => closes.length >= period
    ? average(closes.slice(-period))
    : null;
  const gains = [];
  const losses = [];
  for (let index = Math.max(1, closes.length - 14); index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    gains.push(Math.max(change, 0));
    losses.push(Math.max(-change, 0));
  }
  const averageGain = average(gains);
  const averageLoss = average(losses);
  const rsi14 = gains.length < 14
    ? null
    : averageLoss === 0
      ? 100
      : 100 - (100 / (1 + averageGain / averageLoss));
  const trueRanges = candles.slice(1).map((candle, index) => Math.max(
    candle.high - candle.low,
    Math.abs(candle.high - candles[index].close),
    Math.abs(candle.low - candles[index].close),
  ));
  const atr14 = trueRanges.length >= 14
    ? average(trueRanges.slice(-14))
    : null;
  const emaSeries = (period) => {
    const multiplier = 2 / (period + 1);
    return closes.reduce((series, close) => {
      const previous = series.at(-1);
      series.push(previous === undefined ? close : close * multiplier + previous * (1 - multiplier));
      return series;
    }, []);
  };
  const fastEma = emaSeries(12);
  const slowEma = emaSeries(26);
  const macdSeries = fastEma.map((value, index) => value - slowEma[index]);
  const signalSeries = macdSeries.reduce((series, value) => {
    const previous = series.at(-1);
    series.push(previous === undefined ? value : value * (2 / 10) + previous * (8 / 10));
    return series;
  }, []);
  const sma20 = sma(20);
  const sma50 = sma(50);
  const latest = closes.at(-1);
  const signal = sma20 === null || sma50 === null
    ? "neutral"
    : latest > sma20 && latest > sma50 && sma20 > sma50
      ? "bullish"
      : latest < sma20 && latest < sma50 && sma20 < sma50
        ? "bearish"
        : "neutral";

  return {
    sma20,
    sma50,
    rsi14,
    atr14,
    macd: macdSeries.at(-1) ?? null,
    macd_signal: signalSeries.at(-1) ?? null,
    history_count: candles.length,
    signal,
  };
}

function renderFlaskMarket() {
  if (!state.candles.length) return;
  const indicators = state.indicators || calculateIndicators(state.candles);
  renderMarket({
    symbol: "XAUUSD",
    timeframe: tfAktif,
    terminal: "Flask market feed",
    company: "",
    currency: "USD",
    digits: 2,
    point: 0.01,
    contract_size: state.contractSize,
    as_of: state.tick?.time ?? state.candles.at(-1).time,
    tick: state.tick ?? { bid: null, ask: null },
    candle: state.candles.at(-1),
    candles: state.candles,
    indicators,
    signal: indicators.signal,
    positions: state.positions,
  });
}

async function fetchTick() {
  if (state.tickRequestInProgress) return;
  state.tickRequestInProgress = true;
  try {
    const response = await fetch("http://127.0.0.1:5000/api/tick", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    if (!Number.isFinite(Number(data.bid)) || !Number.isFinite(Number(data.ask))) {
      throw new Error("Respons Flask tick tidak memiliki bid dan ask yang valid.");
    }
    state.tick = {
      bid: Number(data.bid),
      ask: Number(data.ask),
      time: timestampMilliseconds(data.time_utc ?? data.time),
    };
    renderFlaskMarket();
    setConnection("Terhubung ke Flask market feed. Harga tick diperbarui setiap detik.", true);
  } catch (error) {
    setConnection(error.message);
  } finally {
    state.tickRequestInProgress = false;
  }
}

async function fetchCandles() {
  const timeframe = tfAktif;
  const strategyTimeframe = {
    scalping: "M15",
    daytrade: "H1",
    swing: "H4",
  }[state.botMode] || "H1";
  const requestId = ++candleRequestId;
  try {
    const [candlesResponse, indicatorsResponse, signalResponse, strategyIndicatorsResponse] = await Promise.all([
      fetch(`http://127.0.0.1:5000/api/candles?tf=${encodeURIComponent(timeframe)}`, { cache: "no-store" }),
      fetch(`http://127.0.0.1:5000/api/indikator?tf=${encodeURIComponent(timeframe)}`, { cache: "no-store" }),
      fetch(`http://127.0.0.1:5000/api/sinyal?mode=${encodeURIComponent(state.botMode)}`, { cache: "no-store" }),
      fetch(`http://127.0.0.1:5000/api/indikator?tf=${encodeURIComponent(strategyTimeframe)}`, { cache: "no-store" }),
    ]);
    const [rows, indicatorData, signalData, strategyIndicatorData] = await Promise.all([
      candlesResponse.json(),
      indicatorsResponse.json(),
      signalResponse.json(),
      strategyIndicatorsResponse.json(),
    ]);
    if (requestId !== candleRequestId || timeframe !== tfAktif) return;
    if (!candlesResponse.ok) throw new Error(rows.error || `HTTP ${candlesResponse.status}`);
    if (!indicatorsResponse.ok) {
      throw new Error(indicatorData.error || `HTTP ${indicatorsResponse.status}`);
    }
    if (!Array.isArray(rows)) {
      throw new Error("Respons Flask candles harus berupa array.");
    }
    const candles = rows
      .filter((row) => Array.isArray(row) && row.length >= 6)
      .map(([time, open, high, low, close, volume]) => ({
        time: timestampMilliseconds(time),
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume),
      }))
      .filter((candle) => Number.isFinite(candle.time)
        && [candle.open, candle.high, candle.low, candle.close, candle.volume]
          .every(Number.isFinite))
      .slice(-state.bars);
    if (!candles.length) throw new Error("data candle belum tersedia");
    if (!indicatorData.terakhir) throw new Error("data indikator belum tersedia");
    const latestIndicators = indicatorData.terakhir;
    state.candles = candles;
    state.indicators = {
      sma20: latestIndicators.sma20,
      sma50: latestIndicators.sma50,
      rsi14: latestIndicators.rsi,
      atr14: latestIndicators.atr,
      macd: latestIndicators.macd,
      macd_signal: latestIndicators.macd_signal,
      history_count: candles.length,
      signal: indicatorData.tren?.toLowerCase() || "neutral",
    };
    state.strategyIndicators = strategyIndicatorsResponse.ok
      ? strategyIndicatorData.terakhir
      : strategyTimeframe === timeframe ? latestIndicators : null;
    state.strategySignal = signalResponse.ok
      ? signalData
      : { error: signalData.error || `HTTP ${signalResponse.status}` };
    renderFlaskMarket();
    setConnection(`Terhubung ke Flask market feed pada timeframe ${timeframe}.`, true);
  } catch (error) {
    if (requestId !== candleRequestId || timeframe !== tfAktif) return;
    setConnection(error.message);
    state.candles = [];
    state.indicators = null;
    state.strategySignal = { error: error.message };
    state.strategyIndicators = null;
    elements.chart.innerHTML = `<div class="chart-empty"><p>menunggu data ${escapeHtml(timeframe)}</p><small>${escapeHtml(error.message)}</small></div>`;
    elements.trendTitle.textContent = "Data tidak tersedia";
    elements.trendDescription.textContent = error.message;
    elements.trendBadge.textContent = "Terputus";
    elements.trendBadge.className = "trend-badge neutral";
  }
}

function renderStrategySignal() {
  const modeLabels = {
    scalping: "Scalping · M15",
    daytrade: "Day Trade · H1",
    swing: "Swing · H4",
  };
  const signal = state.strategySignal;
  const indicator = state.strategyIndicators;
  const rawValues = indicator
    ? [
      indicator.sma20,
      indicator.sma50,
      indicator.close,
      indicator.macd,
      indicator.macd_signal,
      indicator.macd_hist,
      indicator.rsi,
      indicator.atr,
    ]
    : [];
  const numericValues = rawValues.map(Number);
  const indicatorReady = Boolean(indicator)
    && rawValues.every((value) => value !== null && value !== "")
    && numericValues.every(Number.isFinite);
  const minScore = Number.isFinite(Number(signal?.min_skor))
    ? Number(signal.min_skor)
    : ({ scalping: 2, daytrade: 2, swing: 3 }[state.botMode] || 2);
  const sma20 = Number(indicator?.sma20);
  const sma50 = Number(indicator?.sma50);
  const close = Number(indicator?.close);
  const macd = Number(indicator?.macd);
  const macdSignal = Number(indicator?.macd_signal);
  const macdHistogram = Number(indicator?.macd_hist);
  const rsi = Number(indicator?.rsi);
  const atr = Number(indicator?.atr);
  const smaGap = sma20 - sma50;
  const closeGap = close - sma50;
  const components = indicatorReady ? [
    {
      label: "Tren rata-rata",
      value: sma20 > sma50 ? 1 : -1,
      detail: `SMA20 ${formatNumber(sma20)} vs SMA50 ${formatNumber(sma50)}; selisih ${smaGap >= 0 ? "+" : ""}${formatNumber(smaGap)} (${formatNumber(sma50 ? smaGap / sma50 * 100 : null)}%)`,
    },
    {
      label: "Posisi harga",
      value: close > sma50 ? 1 : -1,
      detail: `Close ${formatNumber(close)}; ${close > sma50 ? "di atas" : "di bawah/sama dengan"} SMA50 dengan jarak ${closeGap >= 0 ? "+" : ""}${formatNumber(closeGap)} (${formatNumber(sma50 ? closeGap / sma50 * 100 : null)}%)`,
    },
    {
      label: "Momentum MACD",
      value: macdHistogram > 0 ? 1 : -1,
      detail: `MACD ${formatNumber(macd)} vs signal ${formatNumber(macdSignal)}; histogram ${macdHistogram >= 0 ? "+" : ""}${formatNumber(macdHistogram)} (${macdHistogram > 0 ? "di atas 0, mendukung BUY" : "di bawah/sama dengan 0, mendukung SELL"})`,
    },
    {
      label: "RSI 14",
      value: rsi > 50 ? 1 : -1,
      detail: `RSI ${formatNumber(rsi)} — ${rsi >= 70 ? "zona tinggi (>70), risiko jenuh beli" : rsi <= 30 ? "zona rendah (<30), risiko jenuh jual" : rsi > 50 ? "di atas 50, momentum bullish" : rsi < 50 ? "di bawah 50, momentum bearish" : "tepat 50, dihitung bearish oleh aturan skor"}`,
    },
  ] : null;
  const score = components ? components.reduce((sum, item) => sum + item.value, 0) : null;
  const distanceAtr = atr > 0 ? Math.abs(closeGap) / atr : null;
  const distanceRejected = signal?.jarak_ditolak === true
    || distanceAtr === null
    || distanceAtr > 3;
  const entryAllowed = signal?.entry_allowed !== false && !distanceRejected;
  const localSignal = entryAllowed
    ? score >= minScore ? "BUY" : score <= -minScore ? "SELL" : null
    : null;
  const isStale = signal?.data_basi === true;
  const direction = entryAllowed ? localSignal || signal?.sinyal_baru || null : null;
  const modeLabel = modeLabels[state.botMode] || state.botMode;
  const distanceDescription = Number.isFinite(distanceAtr)
    ? `${formatNumber(distanceAtr)} ATR dari SMA50`
    : "jarak dari SMA50 tidak dapat dihitung";

  elements.trendTitle.textContent = isStale
    ? `Data sinyal lama · ${modeLabel}`
    : direction ? `${direction} · ${modeLabel}` : `Belum ada sinyal · ${modeLabel}`;
  if (!components) {
    elements.trendDescription.textContent = signal?.error
      || "Data indikator timeframe strategi belum tersedia.";
    return;
  }
  const bullishCount = components.filter((item) => item.value > 0).length;
  const bearishCount = components.length - bullishCount;
  const supporting = components
    .filter((item) => direction === "BUY" ? item.value > 0 : item.value < 0)
    .map((item) => item.label);
  const opposing = components
    .filter((item) => direction === "BUY" ? item.value < 0 : item.value > 0)
    .map((item) => item.label);
  const candleTime = Number(signal?.waktu_candle_tertutup);
  const candleLabel = Number.isFinite(candleTime)
    ? formatTimestamp(candleTime * 1_000)
    : "waktu candle tidak tersedia";
  const conclusion = isStale
    ? "Data candle sudah lama; EA menolak entry dari sinyal ini."
    : distanceRejected
      ? `Entry ditolak agar tidak mengejar harga: ${distanceDescription}; batas maksimum 3 ATR.`
    : direction
      ? `${direction}: ${supporting.length} kondisi mendukung (${supporting.join(", ")}); ${opposing.length} berlawanan${opposing.length ? ` (${opposing.join(", ")})` : ""}. Skor ${score} mencapai ambang ±${minScore}.`
      : `Belum entry: skor ${score} belum mencapai ambang ±${minScore}; perlu sedikitnya ${minScore} poin searah.`;
  elements.trendDescription.innerHTML = `
    <span class="signal-summary">${escapeHtml(modeLabel)} · candle tertutup ${escapeHtml(candleLabel)} · skor ${score} / 4 (${bullishCount} bullish, ${bearishCount} bearish) · ${escapeHtml(distanceDescription)}</span>
    <ul class="signal-reasons">${components.map((item) => `
      <li class="${item.value > 0 ? "is-bullish" : "is-bearish"}">
        <span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.detail)}</strong>
      </li>`).join("")}
    </ul>
    <span class="signal-conclusion">${escapeHtml(conclusion)}</span>
    <span class="signal-summary">Dasar keputusan hanya 4 kondisi indikator ini; bukan jaminan profit.</span>`;
}

function renderMarket(data) {
  const candle = data.candle;
  const previous = data.candles.at(-2);
  const change = previous ? candle.close - previous.close : null;
  const changePercent = previous && previous.close
    ? (change / previous.close) * 100
    : null;
  const quote = data.tick;
  const spread = quote.bid !== null && quote.ask !== null
    ? quote.ask - quote.bid
    : null;
  const digits = Number.isInteger(data.digits) ? data.digits : 2;
  state.digits = digits;

  elements.terminalName.textContent = data.terminal || "MetaTrader 5";
  elements.brokerName.textContent = data.company || "Terminal broker lokal";
  elements.lastPrice.textContent = formatNumber(quote.bid ?? candle.close, digits);
  elements.priceChange.textContent = change === null
    ? `${formatNumber(candle.close, digits)} · harga candle terakhir`
    : `${change >= 0 ? "+" : ""}${formatNumber(change, digits)} (${changePercent >= 0 ? "+" : ""}${formatNumber(changePercent)}%) · candle berjalan`;
  elements.priceChange.className = `quote-change ${change > 0 ? "positive" : change < 0 ? "negative" : ""}`;
  elements.bid.textContent = formatNumber(quote.bid, digits);
  elements.ask.textContent = formatNumber(quote.ask, digits);
  elements.spread.textContent = formatNumber(spread, digits);
  elements.high.textContent = formatNumber(candle.high, digits);
  elements.low.textContent = formatNumber(candle.low, digits);
  elements.watchBid.textContent = formatNumber(quote.bid, digits);
  elements.watchAsk.textContent = formatNumber(quote.ask, digits);
  elements.watchSpread.textContent = formatNumber(spread, digits);
  elements.watchHigh.textContent = formatNumber(candle.high, digits);
  elements.watchLow.textContent = formatNumber(candle.low, digits);
  elements.watchUpdated.textContent = `WIB ${formatTimestamp(data.as_of)}`;
  elements.chartSymbol.textContent = data.symbol;
  elements.chartTimeLabel.textContent = `${data.timeframe} · ${data.currency || "Gold Spot"}`;
  elements.footerTimeframe.textContent = data.timeframe;
  elements.historyLabel.textContent = `${formatNumber(data.indicators.history_count, 0)} candle · ${data.timeframe}`;
  elements.updatedAt.textContent = `Update WIB ${formatTimestamp(data.as_of)}`;
  elements.sma20.textContent = formatNumber(data.indicators.sma20, digits);
  elements.sma50.textContent = formatNumber(data.indicators.sma50, digits);
  elements.rsi.textContent = formatNumber(data.indicators.rsi14);
  elements.rsiState.textContent = data.indicators.rsi14 === null
    ? "Belum cukup histori"
    : data.indicators.rsi14 >= 70
      ? "Jenuh beli"
      : data.indicators.rsi14 <= 30
        ? "Jenuh jual"
        : "Momentum netral";
  elements.atr.textContent = formatNumber(data.indicators.atr14, digits);
  elements.macd.textContent = formatNumber(data.indicators.macd, digits);
  elements.macdSignal.textContent = formatNumber(data.indicators.macd_signal, digits);
  elements.digits.textContent = String(data.digits);
  elements.point.textContent = formatNumber(data.point, Math.min(digits + 1, 8));
  elements.contractSize.textContent = formatNumber(data.contract_size, 2);
  elements.currency.textContent = data.currency || "—";
  elements.trendBadge.textContent = {
    bullish: "Bullish",
    bearish: "Bearish",
    neutral: "Netral",
  }[data.signal] || "Netral";
  elements.trendBadge.className = `trend-badge ${data.signal || "neutral"}`;
  elements.trendTitle.textContent = {
    bullish: "Tren naik terdeteksi",
    bearish: "Tren turun terdeteksi",
    neutral: "Belum ada konfirmasi tren",
  }[data.signal] || "Belum ada konfirmasi tren";
  elements.trendDescription.textContent = describeTrend(data);
  renderStrategySignal();
  document.querySelector("#legend-price").textContent =
    `${data.symbol} ${formatNumber(candle.close, digits)}`;
  document.querySelector("#legend-sma20").textContent =
    formatNumber(data.indicators.sma20, digits);
  document.querySelector("#legend-sma50").textContent =
    formatNumber(data.indicators.sma50, digits);
  renderChart(data.candles, data.indicators, digits, data.positions || state.positions);
}

function describeTrend(data) {
  const { sma20, sma50, rsi14, macd, macd_signal: signal } = data.indicators;
  if (sma20 === null || sma50 === null) {
    return "Histori belum cukup untuk membandingkan SMA 20 dan SMA 50.";
  }
  const trend = data.signal === "bullish"
    ? "Harga berada di atas SMA 20 dan SMA 50 yang mengarah naik."
    : data.signal === "bearish"
      ? "Harga berada di bawah SMA 20 dan SMA 50 yang mengarah turun."
      : "SMA 20 dan SMA 50 belum mengonfirmasi tren yang searah.";
  const momentum = rsi14 === null
    ? "RSI belum tersedia."
    : ` RSI 14 ${formatNumber(rsi14)}${rsi14 >= 70 ? " (zona jenuh beli)" : rsi14 <= 30 ? " (zona jenuh jual)" : ""}.`;
  const macdText = macd === null || signal === null
    ? " MACD belum memiliki histori cukup."
    : macd > signal
      ? " MACD berada di atas garis sinyal."
      : " MACD berada di bawah garis sinyal.";
  return `${trend}${momentum}${macdText} Gunakan ATR untuk menilai volatilitas, bukan sebagai prediksi arah.`;
}

function renderChart(candles, indicators, digits, positions = []) {
  if (!candles.length) {
    elements.chart.innerHTML = `<div class="chart-empty"><p>menunggu data ${escapeHtml(tfAktif)}</p></div>`;
    return;
  }
  const visibleCount = Math.min(candles.length, chartView.bars);
  chartView.fromLatest = Math.min(
    chartView.fromLatest,
    Math.max(0, candles.length - visibleCount),
  );
  const end = Math.max(1, candles.length - chartView.fromLatest);
  const start = Math.max(0, end - visibleCount);
  const visible = candles.slice(start, end);
  if (!visible.length) {
    elements.chart.innerHTML = `<div class="chart-empty"><p>menunggu data ${escapeHtml(tfAktif)}</p></div>`;
    return;
  }
  const chartPositions = positions.filter((position) =>
    position.symbol === "XAUUSD"
    && ["BUY", "SELL"].includes(position.side)
    && [position.open_price, position.sl, position.tp]
      .some((value) => Number.isFinite(Number(value)) && Number(value) > 0));
  const positionPrices = chartPositions.flatMap((position) =>
    [position.open_price, position.sl, position.tp]
      .map(Number)
      .filter((price) => Number.isFinite(price) && price > 0));
  const currentPrice = Number(state.tick?.bid);
  const values = [
    ...visible.flatMap((candle) => [candle.high, candle.low]),
    ...positionPrices,
    ...(Number.isFinite(currentPrice) && currentPrice > 0 ? [currentPrice] : []),
  ];
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const padding = (maximum - minimum || 1) * 0.06;
  const lower = minimum - padding;
  const upper = maximum + padding;
  const priceCenter = Number.isFinite(currentPrice) && currentPrice > 0
    ? currentPrice
    : (lower + upper) / 2;
  const scaledPriceSpan = (upper - lower) * chartView.priceScale;
  const scaledLower = priceCenter - scaledPriceSpan / 2;
  const scaledUpper = priceCenter + scaledPriceSpan / 2;
  const width = 1000;
  const plotWidth = 920;
  const height = 360;
  const topPadding = 20;
  const bottomPadding = 22;
  const priceHeight = height - topPadding - bottomPadding;
  const xStep = plotWidth / visible.length;
  const candleWidth = Math.max(1.5, Math.min(7, xStep * 0.58));
  const y = (price) => topPadding
    + ((scaledUpper - price) / (scaledUpper - scaledLower)) * priceHeight;
  const candlesSvg = visible.map((candle, index) => {
    const center = (index + 0.5) * xStep;
    const isUp = candle.close >= candle.open;
    const color = isUp ? "#24aa9a" : "#f05b62";
    const bodyTop = y(Math.max(candle.open, candle.close));
    const bodyHeight = Math.max(1, Math.abs(y(candle.open) - y(candle.close)));
    const tooltip = `${formatTimestamp(candle.time)} WIB · O ${formatNumber(candle.open, digits)} · H ${formatNumber(candle.high, digits)} · L ${formatNumber(candle.low, digits)} · C ${formatNumber(candle.close, digits)} · Volume ${formatNumber(candle.volume, 0)}`;
    return `<g stroke="${color}" fill="${color}">
      <title>${escapeHtml(tooltip)}</title>
      <line x1="${center}" x2="${center}" y1="${y(candle.high)}" y2="${y(candle.low)}" stroke-width="1"/>
      <rect x="${center - candleWidth / 2}" y="${bodyTop}" width="${candleWidth}" height="${bodyHeight}" rx=".6"/>
    </g>`;
  }).join("");
  const makeAverageLine = (period, color) => {
    if (candles.length < period) return "";
    const points = visible.map((_, index) => {
      const globalIndex = start + index;
      if (globalIndex < period - 1) return null;
      const average = candles.slice(globalIndex - period + 1, globalIndex + 1)
        .reduce((sum, candle) => sum + candle.close, 0) / period;
      return `${(index + 0.5) * xStep},${y(average)}`;
    }).filter(Boolean);
    return `<polyline points="${points.join(" ")}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  };
  const grid = [0, 1, 2, 3, 4, 5, 6].map((index) => {
    const level = scaledUpper - ((scaledUpper - scaledLower) * index) / 6;
    const gridY = topPadding + (priceHeight * index) / 6;
    return `<g><line x1="0" x2="${plotWidth}" y1="${gridY}" y2="${gridY}" stroke="#303030" stroke-width="1" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"/><text x="${width - 8}" y="${gridY + 4}" fill="#b7b7b7" text-anchor="end" font-size="11">${formatNumber(level, digits)}</text></g>`;
  }).join("");
  const maxVolume = Math.max(...visible.map((item) => item.volume), 1);
  const volumeBars = visible.map((candle, index) => {
    const barHeight = (candle.volume / maxVolume) * 42;
    const color = candle.close >= candle.open ? "#24aa9a55" : "#f05b6255";
    return `<rect x="${(index + 0.5) * xStep - candleWidth / 2}" y="${height - barHeight}" width="${candleWidth}" height="${barHeight}" fill="${color}"/>`;
  }).join("");
  const positionLevels = chartPositions.flatMap((position) => {
    const side = position.side;
    const lineLevels = [
      { name: "OPEN", price: Number(position.open_price), color: "#e6535b" },
      { name: "SL", price: Number(position.sl), color: "#e6535b" },
      { name: "TP", price: Number(position.tp), color: "#e6535b" },
    ].filter((level) => Number.isFinite(level.price) && level.price > 0);
    return lineLevels.map((level) => {
      const priceY = y(level.price);
      return {
        ...level,
        side,
        lineY: priceY,
        labelY: priceY,
      };
    });
  }).sort((left, right) => left.labelY - right.labelY);
  const positionLines = positionLevels.map((level) => {
      return `<line x1="0" x2="${plotWidth}" y1="${level.lineY}" y2="${level.lineY}" stroke="${level.color}" stroke-width="1" stroke-dasharray="6 4" vector-effect="non-scaling-stroke"/>`;
  }).join("");
  const positionDescriptions = chartPositions.map((position) => {
    const entry = positionLevels.find((level) =>
      level.side === position.side && level.name === "OPEN");
    if (!entry) return "";
    return `<text x="8" y="${Math.max(topPadding + 10, entry.lineY - 4)}" fill="#e96b70" font-size="8" font-weight="600">${escapeHtml(`${position.side} ${formatNumber(position.volume, 2)} | ${formatNumber(position.profit, 2)} USD`)}</text>`;
  }).join("");
  const hasCurrentPrice = Number.isFinite(currentPrice) && currentPrice > 0;
  const axisLabels = [
    ...positionLevels.map((level) => ({ ...level, isCurrentPrice: false })),
    ...(hasCurrentPrice
      ? [{
        name: "PRICE",
        price: currentPrice,
        color: "#24aa9a",
        lineY: y(currentPrice),
        labelY: y(currentPrice),
        isCurrentPrice: true,
      }]
      : []),
  ].sort((left, right) => left.lineY - right.lineY);
  const axisLabelGap = 13;
  axisLabels.forEach((label, index) => {
    label.labelY = Math.max(topPadding + 7, label.lineY);
    if (index > 0) {
      label.labelY = Math.max(label.labelY, axisLabels[index - 1].labelY + axisLabelGap);
    }
  });
  if (axisLabels.length) {
    const overflow = axisLabels.at(-1).labelY - (height - bottomPadding - 7);
    if (overflow > 0) {
      axisLabels.forEach((label) => { label.labelY -= overflow; });
    }
  }
  const currentPriceLine = hasCurrentPrice
    ? `<line x1="0" x2="${plotWidth}" y1="${y(currentPrice)}" y2="${y(currentPrice)}" stroke="#25a99a" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>`
    : "";
  const axisPriceTags = axisLabels.map((label) => {
    const text = label.isCurrentPrice
      ? formatNumber(label.price, digits)
      : `${label.name === "OPEN" ? label.side : label.name} ${formatNumber(label.price, digits)}`;
    const tagY = label.labelY - (label.isCurrentPrice ? 7 : 6);
    const tagHeight = label.isCurrentPrice ? 14 : 12;
    return `<g class="position-price-tag">
      ${Math.abs(label.labelY - label.lineY) > 1
        ? `<line x1="${plotWidth}" x2="${plotWidth + 4}" y1="${label.lineY}" y2="${label.labelY}" stroke="${label.color}" stroke-width=".7" opacity=".8"/>`
        : ""}
      <rect x="${plotWidth + 1}" y="${tagY}" width="${width - plotWidth - 2}" height="${tagHeight}" fill="${label.isCurrentPrice ? "#24aa9a" : "#080808"}" fill-opacity="${label.isCurrentPrice ? "1" : ".96"}"/>
      <text x="${width - 8}" y="${label.labelY + 3}" fill="${label.isCurrentPrice ? "#061411" : label.color}" text-anchor="end" font-size="${label.isCurrentPrice ? "8" : "7"}" font-weight="600">${escapeHtml(text)}</text>
    </g>`;
  }).join("");
  const timestamps = [visible[0], visible[Math.floor(visible.length / 2)], visible.at(-1)]
    .map((candle) => {
      const date = new Date(candle.time);
      return Number.isNaN(date.getTime())
        ? "—"
        : new Intl.DateTimeFormat("id-ID", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "Asia/Jakarta",
          }).format(date);
    });

  elements.historyLabel.textContent = `${visible.length} / ${candles.length} candle · ${tfAktif}`;
  elements.chart.innerHTML = `<svg class="mt5-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Grafik candlestick XAUUSD. Roda mouse untuk zoom, tarik untuk scroll.">
    <rect class="chart-background" x="0" y="0" width="${width}" height="${height}"/>
    <rect class="chart-price-axis" x="${plotWidth}" y="0" width="${width - plotWidth}" height="${height}"/>
    <line x1="${plotWidth}" x2="${plotWidth}" y1="0" y2="${height}" stroke="#363636" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <defs><clipPath id="chart-plot-clip"><rect x="0" y="${topPadding}" width="${plotWidth}" height="${priceHeight}"/></clipPath></defs>
    ${grid}
    <g clip-path="url(#chart-plot-clip)">
      ${volumeBars}
      ${candlesSvg}
      ${makeAverageLine(20, "#e8b44c")}
      ${makeAverageLine(50, "#8e83e8")}
      ${positionLines}
    </g>
    ${currentPriceLine}
    ${positionDescriptions}
    ${axisPriceTags}
  </svg>
  <div class="chart-time-axis"><span>${escapeHtml(timestamps[0])}</span><span>${escapeHtml(timestamps[1])}</span><span>${escapeHtml(timestamps[2])}</span></div>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function redrawChartViewport() {
  if (!state.candles.length) return;
  renderChart(state.candles, state.indicators, state.digits, state.positions);
}

function bindChartNavigation() {
  elements.chart.addEventListener("wheel", (event) => {
    if (!state.candles.length) return;
    event.preventDefault();
    if (event.shiftKey) {
      chartView.priceScale = Math.max(0.2, Math.min(
        8,
        chartView.priceScale * (event.deltaY > 0 ? 1.2 : 0.83),
      ));
      redrawChartViewport();
      return;
    }
    const count = Math.min(chartView.bars, state.candles.length);
    const end = Math.max(1, state.candles.length - chartView.fromLatest);
    const start = Math.max(0, end - count);
    const rect = elements.chart.getBoundingClientRect();
    const plotRatio = Math.max(0, Math.min(1,
      (event.clientX - rect.left) / rect.width / 0.92));
    const anchor = start + (end - start) * plotRatio;
    const minimumBars = Math.min(20, state.candles.length);
    const nextCount = Math.max(minimumBars, Math.min(
      state.candles.length,
      Math.round(count * (event.deltaY > 0 ? 1.2 : 0.83)),
    ));
    const nextStart = Math.max(0, Math.min(
      state.candles.length - nextCount,
      anchor - plotRatio * nextCount,
    ));
    chartView.bars = nextCount;
    chartView.fromLatest = state.candles.length - nextStart - nextCount;
    redrawChartViewport();
  }, { passive: false });

  document.querySelector("#chart-price-zoom-in").addEventListener("click", () => {
    chartView.priceScale = Math.max(0.2, chartView.priceScale * 0.8);
    redrawChartViewport();
  });
  document.querySelector("#chart-price-zoom-out").addEventListener("click", () => {
    chartView.priceScale = Math.min(8, chartView.priceScale * 1.25);
    redrawChartViewport();
  });

  elements.chart.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".mt5-chart") || event.button !== 0) return;
    chartDrag = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      fromLatest: chartView.fromLatest,
      bars: Math.min(chartView.bars, state.candles.length),
    };
    elements.chart.classList.add("is-chart-dragging");
    elements.chart.setPointerCapture(event.pointerId);
  });

  elements.chart.addEventListener("pointermove", (event) => {
    if (!chartDrag || chartDrag.pointerId !== event.pointerId) return;
    const rect = elements.chart.getBoundingClientRect();
    const barsPerPixel = chartDrag.bars / (rect.width * 0.92);
    const maxOffset = Math.max(0, state.candles.length - chartDrag.bars);
    chartView.fromLatest = Math.max(0, Math.min(
      maxOffset,
      chartDrag.fromLatest + (event.clientX - chartDrag.clientX) * barsPerPixel,
    ));
    redrawChartViewport();
  });

  const endChartDrag = (event) => {
    if (!chartDrag || chartDrag.pointerId !== event.pointerId) return;
    chartDrag = null;
    elements.chart.classList.remove("is-chart-dragging");
    if (elements.chart.hasPointerCapture(event.pointerId)) {
      elements.chart.releasePointerCapture(event.pointerId);
    }
  };
  elements.chart.addEventListener("pointerup", endChartDrag);
  elements.chart.addEventListener("pointercancel", endChartDrag);
}

function formatMoney(value, currency) {
  try {
    return new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: /^[A-Z]{3}$/.test(currency) ? currency : "USD",
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${formatNumber(value)} ${escapeHtml(currency || "USD")}`;
  }
}

function renderPortfolio(data) {
  const currency = data.currency || "USD";
  const contractSize = Number(data.contract_size);
  state.contractSize = Number.isFinite(contractSize) && contractSize > 0
    ? contractSize
    : null;
  elements.portfolioBalance.textContent = formatMoney(data.balance, currency);
  elements.portfolioEquity.textContent = formatMoney(data.equity, currency);
  elements.portfolioMargin.textContent = formatMoney(data.margin, currency);
  elements.portfolioFreeMargin.textContent = formatMoney(data.free_margin, currency);
  elements.portfolioConnection.textContent = "Akun demo terhubung";
  elements.portfolioConnection.className = "portfolio-state online";
  const positions = Array.isArray(data.positions) ? data.positions : [];
  state.positions = positions;
  renderFlaskMarket();
  elements.positionsCount.textContent = `${positions.length} posisi`;
  elements.portfolioPositions.innerHTML = positions.length
    ? positions.map((position) => {
      const profit = Number(position.profit);
      const profitClass = profit > 0 ? "position-profit" : profit < 0 ? "position-loss" : "";
      const stop = Number(position.sl) > 0 ? formatNumber(position.sl) : "—";
      const target = Number(position.tp) > 0 ? formatNumber(position.tp) : "—";
      return `<tr>
        <td>${escapeHtml(position.symbol)}</td>
        <td>${escapeHtml(position.side)}</td>
        <td>${formatNumber(position.volume, 2)}</td>
        <td>${formatNumber(position.open_price)}</td>
        <td>${stop} / ${target}</td>
        <td class="${profitClass}">${formatMoney(profit, currency)}</td>
      </tr>`;
    }).join("")
    : '<tr><td colspan="6">Tidak ada posisi terbuka.</td></tr>';
}

function updateBotControls(data) {
  state.portfolioConnected = data.demo_connected === true && data.is_demo === true;
  state.botEnabled = data.enabled === true;
  state.botApplied = data.applied === true;
  state.botMode = data.mode || "daytrade";
  elements.botMode.value = state.botMode;
  elements.botMode.disabled = !state.portfolioConnected || state.botRequestInProgress;
  elements.botToggle.disabled = !state.portfolioConnected || state.botRequestInProgress;
  elements.botToggle.textContent = !state.portfolioConnected
    ? "Menunggu koneksi akun demo"
    : state.botEnabled
      ? "Nonaktifkan bot"
      : "Aktifkan bot demo";
  elements.botToggle.classList.toggle("is-active", state.botEnabled);
  const modeApplied = data.applied_mode === state.botMode;
  elements.botStatus.className = `portfolio-state ${
    state.botEnabled && state.botApplied && modeApplied ? "online" : state.botEnabled ? "" : "offline"
  }`;
  elements.botStatus.textContent = !state.portfolioConnected
    ? "Menunggu EA"
    : state.botEnabled && state.botApplied && modeApplied
      ? "Aktif di EA"
      : state.botEnabled
        ? "Menerapkan mode"
        : state.botApplied
          ? "Menunggu nonaktif"
          : "Nonaktif";
  if (!state.portfolioConnected) {
    elements.botMessage.textContent = "Portofolio demo belum tersambung; bot tidak dapat diaktifkan.";
  } else if (state.botEnabled && state.botApplied && modeApplied) {
    elements.botMessage.textContent = `EA demo menjalankan mode ${state.botMode}. SL/TP dan trailing posisi mengikuti preset saat entry.`;
  } else if (state.botEnabled) {
    elements.botMessage.textContent = "Menunggu EA demo menerapkan status atau mode terbaru.";
  } else if (state.botApplied) {
    elements.botMessage.textContent = "Menunggu EA demo menerapkan perintah nonaktif.";
  } else {
    elements.botMessage.textContent = "Bot nonaktif; EA tidak akan membuka posisi baru.";
  }
}

async function fetchPortfolio() {
  try {
    const response = await fetch("http://127.0.0.1:5000/api/portfolio", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    renderPortfolio(data);
  } catch (error) {
    state.portfolioConnected = false;
    state.positions = [];
    state.contractSize = null;
    renderFlaskMarket();
    elements.portfolioConnection.textContent = "EA demo terputus";
    elements.portfolioConnection.className = "portfolio-state offline";
    elements.portfolioBalance.textContent = "—";
    elements.portfolioEquity.textContent = "—";
    elements.portfolioMargin.textContent = "—";
    elements.portfolioFreeMargin.textContent = "—";
    elements.positionsCount.textContent = "—";
    elements.portfolioPositions.innerHTML =
      `<tr><td colspan="6">${escapeHtml(error.message)}</td></tr>`;
  }
}

async function fetchBotStatus() {
  try {
    const response = await fetch("http://127.0.0.1:5000/api/bot", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    updateBotControls(data);
  } catch (error) {
    state.portfolioConnected = false;
    elements.botToggle.disabled = true;
    elements.botToggle.textContent = "Kontrol bot tidak tersedia";
    elements.botStatus.textContent = "Terputus";
    elements.botStatus.className = "portfolio-state offline";
    elements.botMessage.textContent = error.message;
  }
}

async function toggleBot() {
  if (!state.portfolioConnected || state.botRequestInProgress) return;
  state.botRequestInProgress = true;
  elements.botToggle.disabled = true;
  try {
    const response = await fetch("http://127.0.0.1:5000/api/bot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !state.botEnabled }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    updateBotControls(data);
  } catch (error) {
    elements.botMessage.textContent = error.message;
  } finally {
    state.botRequestInProgress = false;
    fetchBotStatus();
  }
}

async function changeBotMode() {
  if (!state.portfolioConnected || state.botRequestInProgress) return;
  state.botRequestInProgress = true;
  elements.botToggle.disabled = true;
  elements.botMode.disabled = true;
  try {
    const response = await fetch("http://127.0.0.1:5000/api/bot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: state.botEnabled, mode: elements.botMode.value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    updateBotControls(data);
    fetchCandles();
  } catch (error) {
    elements.botMessage.textContent = error.message;
    fetchBotStatus();
  } finally {
    state.botRequestInProgress = false;
    elements.botMode.disabled = !state.portfolioConnected;
    elements.botToggle.disabled = !state.portfolioConnected;
  }
}

document.querySelectorAll("[data-timeframe]").forEach((button) => {
  button.addEventListener("click", () => {
    tfAktif = button.dataset.timeframe;
    chartView.bars = 60;
    chartView.fromLatest = 0;
    chartView.priceScale = 1;
    elements.footerTimeframe.textContent = tfAktif;
    document.querySelectorAll("[data-timeframe]").forEach((item) => {
      item.classList.toggle("active", item === button);
    });
    state.candles = [];
    state.indicators = null;
    elements.chart.innerHTML = `<div class="chart-empty"><p>menunggu data ${escapeHtml(tfAktif)}</p></div>`;
    fetchCandles();
  });
});

function refreshMarket() {
  fetchTick();
  fetchCandles();
}

document.querySelector("#refresh-button").addEventListener("click", refreshMarket);
document.querySelector("#chart-refresh").addEventListener("click", refreshMarket);
elements.botToggle.addEventListener("click", toggleBot);
elements.botMode.addEventListener("change", changeBotMode);
bindChartNavigation();

refreshMarket();
fetchPortfolio();
fetchBotStatus();
window.setInterval(fetchTick, 1_000);
window.setInterval(fetchCandles, 5_000);
window.setInterval(fetchPortfolio, 5_000);
window.setInterval(fetchBotStatus, 5_000);
