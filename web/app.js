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
  chartMode: "tv",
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
  chart: document.querySelector("#mt5-chart-container"),
  chartWrap: document.querySelector("#chart-wrap"),
  tvContainer: document.querySelector("#tradingview-container"),
  priceZoomControls: document.querySelector("#price-zoom-controls"),
  legendSourceStatus: document.querySelector("#legend-source-status"),
  chartNavHint: document.querySelector("#chart-navigation-hint"),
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
    const elAsk = document.querySelector("#trade-ask-price");
    const elBid = document.querySelector("#trade-bid-price");
    if (elAsk) elAsk.textContent = formatNumber(data.ask);
    if (elBid) elBid.textContent = formatNumber(data.bid);
    renderPriceLinesOverlay();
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
    : ({ scalping: 2, daytrade: 2, swing: 3, nekat: 1 }[state.botMode] || 1);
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
  const maxDistance = Number(signal?.maks_jarak_sma50_atr) || 7.0;
  const distanceAtr = atr > 0 ? Math.abs(closeGap) / atr : null;
  const distanceRejected = signal?.jarak_ditolak === true
    || distanceAtr === null
    || distanceAtr > maxDistance;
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
      ? `Entry ditolak agar tidak mengejar harga: ${distanceDescription}; batas maksimum ${maxDistance} ATR.`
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
  if (state.chartMode === "tv") {
    elements.chartTimeLabel.textContent = `TradingView Live · ${tfAktif}`;
    elements.historyLabel.textContent = `TradingView Live · ${tfAktif}`;
  } else {
    elements.chartTimeLabel.textContent = `${data.timeframe} · ${data.currency || "Gold Spot"}`;
    elements.historyLabel.textContent = `${formatNumber(data.indicators.history_count, 0)} candle · ${data.timeframe}`;
  }
  elements.footerTimeframe.textContent = data.timeframe;
  elements.updatedAt.textContent = `Update WIB ${formatTimestamp(data.as_of)}`;
  updatePivotPoints(Number(candle.high), Number(candle.low), Number(candle.close));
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
  const plotWidth = 915;
  const height = 500;
  const topPadding = 20;
  const bottomPadding = 24;
  const priceHeight = height - topPadding - bottomPadding;
  const xStep = plotWidth / visible.length;
  const candleWidth = Math.max(2, Math.min(8.5, xStep * 0.62));
  const y = (price) => topPadding
    + ((scaledUpper - price) / (scaledUpper - scaledLower)) * priceHeight;
  const candlesSvg = visible.map((candle, index) => {
    const center = (index + 0.5) * xStep;
    const isUp = candle.close >= candle.open;
    const color = isUp ? "#10b981" : "#ef4444";
    const bodyTop = y(Math.max(candle.open, candle.close));
    const bodyHeight = Math.max(1, Math.abs(y(candle.open) - y(candle.close)));
    const tooltip = `${formatTimestamp(candle.time)} WIB · O ${formatNumber(candle.open, digits)} · H ${formatNumber(candle.high, digits)} · L ${formatNumber(candle.low, digits)} · C ${formatNumber(candle.close, digits)} · Vol ${formatNumber(candle.volume, 0)}`;
    return `<g stroke="${color}" fill="${color}">
      <title>${escapeHtml(tooltip)}</title>
      <line x1="${center}" x2="${center}" y1="${y(candle.high)}" y2="${y(candle.low)}" stroke-width="1.2"/>
      <rect x="${center - candleWidth / 2}" y="${bodyTop}" width="${candleWidth}" height="${bodyHeight}" rx=".5"/>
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
    return `<polyline points="${points.join(" ")}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
  };
  const grid = [0, 1, 2, 3, 4, 5, 6].map((index) => {
    const level = scaledUpper - ((scaledUpper - scaledLower) * index) / 6;
    const gridY = topPadding + (priceHeight * index) / 6;
    return `<g><line x1="0" x2="${plotWidth}" y1="${gridY}" y2="${gridY}" stroke="#1c2534" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/><text x="${width - 8}" y="${gridY + 4}" fill="#7c8ba1" text-anchor="end" font-family="'SF Mono', 'Roboto Mono', Consolas, monospace" font-size="10.5">${formatNumber(level, digits)}</text></g>`;
  }).join("");
  const maxVolume = Math.max(...visible.map((item) => item.volume), 1);
  const volumeBars = visible.map((candle, index) => {
    const barHeight = (candle.volume / maxVolume) * 55;
    const color = candle.close >= candle.open ? "rgba(16, 185, 129, 0.25)" : "rgba(239, 68, 68, 0.25)";
    return `<rect x="${(index + 0.5) * xStep - candleWidth / 2}" y="${height - barHeight}" width="${candleWidth}" height="${barHeight}" fill="${color}"/>`;
  }).join("");
  const positionLevels = chartPositions.flatMap((position) => {
    const side = position.side;
    const lineLevels = [
      { name: "ENTRY", price: Number(position.open_price), color: "#f59e0b" },
      { name: "SL", price: Number(position.sl), color: "#ef4444" },
      { name: "TP", price: Number(position.tp), color: "#10b981" },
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
      return `<line x1="0" x2="${plotWidth}" y1="${level.lineY}" y2="${level.lineY}" stroke="${level.color}" stroke-width="1.3" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>`;
  }).join("");
  const positionDescriptions = chartPositions.map((position) => {
    const entry = positionLevels.find((level) =>
      level.side === position.side && level.name === "ENTRY");
    if (!entry) return "";
    const color = position.side === "BUY" ? "#10b981" : "#ef4444";
    return `<g class="position-label-pill">
      <rect x="10" y="${Math.max(topPadding + 2, entry.lineY - 15)}" width="280" height="18" rx="3" fill="#0b0f17" fill-opacity="0.9" stroke="${color}" stroke-width="1"/>
      <text x="16" y="${Math.max(topPadding + 14, entry.lineY - 2)}" fill="${color}" font-family="'SF Mono', 'Roboto Mono', Consolas, monospace" font-size="10" font-weight="700">${escapeHtml(`${position.side} ${formatNumber(position.volume, 2)} Lot @ ${formatNumber(position.open_price)} | P/L: ${formatNumber(position.profit, 2)} USD`)}</text>
    </g>`;
  }).join("");
  const hasCurrentPrice = Number.isFinite(currentPrice) && currentPrice > 0;
  const axisLabels = [
    ...positionLevels.map((level) => ({ ...level, isCurrentPrice: false })),
    ...(hasCurrentPrice
      ? [{
        name: "PRICE",
        price: currentPrice,
        color: "#06b6d4",
        lineY: y(currentPrice),
        labelY: y(currentPrice),
        isCurrentPrice: true,
      }]
      : []),
  ].sort((left, right) => left.lineY - right.lineY);
  const axisLabelGap = 16;
  axisLabels.forEach((label, index) => {
    label.labelY = Math.max(topPadding + 8, label.lineY);
    if (index > 0) {
      label.labelY = Math.max(label.labelY, axisLabels[index - 1].labelY + axisLabelGap);
    }
  });
  if (axisLabels.length) {
    const overflow = axisLabels.at(-1).labelY - (height - bottomPadding - 8);
    if (overflow > 0) {
      axisLabels.forEach((label) => { label.labelY -= overflow; });
    }
  }
  const currentPriceLine = hasCurrentPrice
    ? `<line x1="0" x2="${plotWidth}" y1="${y(currentPrice)}" y2="${y(currentPrice)}" stroke="#06b6d4" stroke-width="1.2" stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/>`
    : "";
  const axisPriceTags = axisLabels.map((label) => {
    const text = label.isCurrentPrice
      ? formatNumber(label.price, digits)
      : `${label.name} ${formatNumber(label.price, digits)}`;
    const tagY = label.labelY - 8;
    const tagHeight = 16;
    const bgColor = label.isCurrentPrice ? "#06b6d4" : "#101622";
    const textColor = label.isCurrentPrice ? "#041b22" : label.color;
    const strokeColor = label.isCurrentPrice ? "#22d3ee" : label.color;
    return `<g class="position-price-tag">
      ${Math.abs(label.labelY - label.lineY) > 1
        ? `<line x1="${plotWidth}" x2="${plotWidth + 4}" y1="${label.lineY}" y2="${label.labelY}" stroke="${label.color}" stroke-width="1" opacity=".8"/>`
        : ""}
      <rect x="${plotWidth + 1}" y="${tagY}" width="${width - plotWidth - 3}" height="${tagHeight}" rx="3" fill="${bgColor}" stroke="${strokeColor}" stroke-width="1"/>
      <text x="${width - 7}" y="${label.labelY + 3.5}" fill="${textColor}" text-anchor="end" font-family="'SF Mono', 'Roboto Mono', Consolas, monospace" font-size="10" font-weight="700">${escapeHtml(text)}</text>
    </g>`;
  }).join("");
  const sampleIndices = [
    0,
    Math.floor(visible.length * 0.25),
    Math.floor(visible.length * 0.5),
    Math.floor(visible.length * 0.75),
    visible.length - 1
  ].filter((idx, i, arr) => arr.indexOf(idx) === i && visible[idx]);

  const timestamps = sampleIndices.map((idx) => {
    const candle = visible[idx];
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
    <rect class="chart-background" x="0" y="0" width="${width}" height="${height}" fill="#0a0e17"/>
    <rect class="chart-price-axis" x="${plotWidth}" y="0" width="${width - plotWidth}" height="${height}" fill="#0d121c"/>
    <line x1="${plotWidth}" x2="${plotWidth}" y1="0" y2="${height}" stroke="#1e293b" stroke-width="1" vector-effect="non-scaling-stroke"/>
    <defs><clipPath id="chart-plot-clip"><rect x="0" y="${topPadding}" width="${plotWidth}" height="${priceHeight}"/></clipPath></defs>
    ${grid}
    <g clip-path="url(#chart-plot-clip)">
      ${volumeBars}
      ${candlesSvg}
      ${makeAverageLine(20, "#f59e0b")}
      ${makeAverageLine(50, "#8b5cf6")}
      ${positionLines}
    </g>
    ${currentPriceLine}
    ${positionDescriptions}
    ${axisPriceTags}
  </svg>
  <div class="chart-time-axis">${timestamps.map((t) => `<span>${escapeHtml(t)}</span>`).join("")}</div>`;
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

function renderPositionOverlay(positions, currency = "USD") {
  const overlayWrap = document.querySelector("#chart-position-overlay");
  const overlayCards = document.querySelector("#position-overlay-cards");
  const countBadge = document.querySelector("#overlay-positions-count");
  const quickPnl = document.querySelector("#overlay-quick-pnl");
  const tabBadgePos = document.querySelector("#tab-badge-positions");

  if (!overlayWrap || !overlayCards) return;

  if (tabBadgePos) tabBadgePos.textContent = String(positions.length);

  if (!positions || positions.length === 0) {
    if (countBadge) countBadge.textContent = "0 Posisi";
    if (quickPnl) {
      quickPnl.textContent = "Standby";
      quickPnl.className = "overlay-quick-pnl";
    }
    overlayCards.innerHTML = `
      <div class="pos-hud-empty">
        <span class="empty-icon">⚪</span>
        <span>Tidak ada posisi aktif saat ini · Menunggu sinyal analisa</span>
      </div>`;
    return;
  }

  let totalProfit = 0;
  let totalLots = 0;
  for (const pos of positions) {
    totalProfit += Number(pos.profit) || 0;
    totalLots += Number(pos.volume) || 0;
  }

  if (countBadge) {
    countBadge.textContent = `${positions.length} Posisi (${totalLots.toFixed(2)} Lot)`;
  }
  if (quickPnl) {
    quickPnl.textContent = formatMoney(totalProfit, currency);
    quickPnl.className = `overlay-quick-pnl ${totalProfit >= 0 ? "positive" : "negative"}`;
  }

  overlayCards.innerHTML = positions.map((pos) => {
    const side = (pos.side || "BUY").toUpperCase();
    const sideClass = side === "BUY" ? "buy" : "sell";
    const openPrice = Number(pos.open_price) || 0;
    const currentPrice = Number(pos.current_price) || openPrice;
    const sl = Number(pos.sl) || 0;
    const tp = Number(pos.tp) || 0;
    const profit = Number(pos.profit) || 0;
    const profitClass = profit >= 0 ? "positive" : "negative";

    let tpDistText = "—";
    if (tp > 0) {
      const tpDiff = Math.abs(tp - openPrice);
      tpDistText = `Target: +${tpDiff.toFixed(2)} pts`;
    }

    let slDistText = "—";
    if (sl > 0) {
      const slDiff = Math.abs(openPrice - sl);
      slDistText = `Risiko: -${slDiff.toFixed(2)} pts`;
    }

    let rrText = "—";
    if (sl > 0 && tp > 0) {
      const risk = Math.abs(openPrice - sl);
      const reward = Math.abs(tp - openPrice);
      if (risk > 0) {
        rrText = `1 : ${(reward / risk).toFixed(2)}`;
      }
    }

    return `
      <div class="pos-hud-card ${sideClass}">
        <div class="pos-hud-main">
          <span class="pos-side-badge ${sideClass}">${side}</span>
          <span class="pos-symbol">${escapeHtml(pos.symbol || "XAUUSD")}</span>
          <span class="pos-lot">${formatNumber(pos.volume, 2)} Lot</span>
          <span class="pos-pnl ${profitClass}">${formatMoney(profit, currency)}</span>
        </div>
        <div class="pos-hud-details">
          <div class="pos-price-item">
            <span class="label">ENTRY</span>
            <strong class="val">${formatNumber(openPrice)}</strong>
          </div>
          <div class="pos-price-item current">
            <span class="label">HARGA SAAT INI</span>
            <strong class="val">${formatNumber(currentPrice)}</strong>
          </div>
          <div class="pos-price-item tp">
            <span class="label">TAKE PROFIT (TP)</span>
            <strong class="val">${tp > 0 ? formatNumber(tp) : "—"}</strong>
            <small class="dist">${tpDistText}</small>
          </div>
          <div class="pos-price-item sl">
            <span class="label">STOP LOSS (SL)</span>
            <strong class="val">${sl > 0 ? formatNumber(sl) : "—"}</strong>
            <small class="dist">${slDistText}</small>
          </div>
          <div class="pos-price-item rr">
            <span class="label">R : R</span>
            <strong class="val">${rrText}</strong>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function renderPortfolio(data) {
  const currency = data.currency || "USD";
  const contractSize = Number(data.contract_size);
  state.balance = Number(data.balance);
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

  // Render floating HUD over TradingView & MT5 charts
  renderPositionOverlay(positions, currency);
  renderPriceLinesOverlay();

  const closeCount = document.querySelector("#close-all-count");
  if (closeCount) closeCount.textContent = String(positions.length);

  elements.portfolioPositions.innerHTML = positions.length
    ? positions.map((position) => {
      const profit = Number(position.profit);
      const profitClass = profit > 0 ? "position-profit" : profit < 0 ? "position-loss" : "";
      const stop = Number(position.sl) > 0 ? formatNumber(position.sl) : "—";
      const target = Number(position.tp) > 0 ? formatNumber(position.tp) : "—";
      const current = Number(position.current_price) > 0 ? formatNumber(position.current_price) : "—";
      const open = Number(position.open_price);
      let rrText = "—";
      if (Number(position.sl) > 0 && Number(position.tp) > 0) {
        const risk = Math.abs(open - Number(position.sl));
        const reward = Math.abs(Number(position.tp) - open);
        if (risk > 0) rrText = `1 : ${(reward / risk).toFixed(2)}`;
      }
      const ticketAttr = position.ticket ? escapeHtml(String(position.ticket)) : "";
      return `<tr>
        <td><strong>${escapeHtml(position.symbol)}</strong></td>
        <td><span class="pos-side-badge ${(position.side || 'buy').toLowerCase()}">${escapeHtml(position.side)}</span></td>
        <td>${formatNumber(position.volume, 2)}</td>
        <td>${formatNumber(position.open_price)}</td>
        <td>${current}</td>
        <td>${stop}</td>
        <td>${target}</td>
        <td>${rrText}</td>
        <td class="${profitClass}"><strong>${formatMoney(profit, currency)}</strong></td>
        <td style="text-align:center;"><button type="button" class="btn-pos-close" data-ticket="${ticketAttr}" title="Tutup Posisi Ini">✕ Tutup</button></td>
      </tr>`;
    }).join("")
    : '<tr><td colspan="10">Tidak ada posisi terbuka saat ini.</td></tr>';
}

function updateBotControls(data) {
  state.portfolioConnected = data.demo_connected === true && data.is_demo === true;
  state.botEnabled = data.enabled === true;
  state.botApplied = data.applied === true;
  state.botMode = data.mode || "daytrade";
  elements.botMode.value = state.botMode;
  elements.botMode.disabled = state.botRequestInProgress;
  elements.botToggle.disabled = !state.portfolioConnected || state.botRequestInProgress;
  elements.botToggle.textContent = !state.portfolioConnected
    ? "Menunggu koneksi akun demo"
    : state.botEnabled
      ? "Nonaktifkan bot"
      : "Aktifkan bot demo";
  elements.botToggle.classList.toggle("is-active", state.botEnabled);
  const modeApplied = data.applied_mode === state.botMode;
  const modePill = document.querySelector("#topbar-mode-pill");
  if (modePill) {
    const modeNames = { scalping: "Scalping · M15", daytrade: "Day Trade · H1", swing: "Swing · H4", nekat: "Nekat Trade · M5" };
    modePill.textContent = modeNames[state.botMode] || state.botMode;
    modePill.style.display = "inline-flex";
  }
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
    renderPositionOverlay([], "USD");
    elements.portfolioConnection.textContent = "EA demo terputus";
    elements.portfolioConnection.className = "portfolio-state offline";
    elements.portfolioBalance.textContent = "—";
    elements.portfolioEquity.textContent = "—";
    elements.portfolioMargin.textContent = "—";
    elements.portfolioFreeMargin.textContent = "—";
    elements.positionsCount.textContent = "—";
    elements.portfolioPositions.innerHTML =
      `<tr><td colspan="10">${escapeHtml(error.message)}</td></tr>`;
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
  if (state.botRequestInProgress) return;
  state.botRequestInProgress = true;
  elements.botMode.disabled = true;
  const newMode = elements.botMode.value;
  state.botMode = newMode;

  const modeTfMap = { scalping: "M15", daytrade: "H1", swing: "H4", nekat: "M5" };
  const targetTf = modeTfMap[newMode] || "H1";
  setTimeframe(targetTf);

  try {
    const response = await fetch("http://127.0.0.1:5000/api/bot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: state.botEnabled, mode: newMode }),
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
    elements.botMode.disabled = false;
    elements.botToggle.disabled = !state.portfolioConnected;
  }
}

const TRADINGVIEW_INTERVALS = {
  M1: "1",
  M5: "5",
  M15: "15",
  M30: "30",
  H1: "60",
  H4: "240",
  D1: "D",
};

let currentTvInterval = null;

function ensureTradingViewScript() {
  if (typeof TradingView !== "undefined") {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let script = document.querySelector('script[src*="tradingview.com/tv.js"]');
    if (!script) {
      script = document.createElement("script");
      script.src = "https://s3.tradingview.com/tv.js";
      script.async = true;
      document.head.appendChild(script);
    }
    const timer = setTimeout(() => {
      if (typeof TradingView !== "undefined") resolve();
      else reject(new Error("Timeout memuat TradingView API"));
    }, 7000);
    script.addEventListener("load", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    script.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("Gagal mengunduh TradingView API"));
    }, { once: true });
  });
}

function initTradingView(interval = "60") {
  if (!elements.tvContainer) return;

  ensureTradingViewScript()
    .then(() => {
      elements.tvContainer.innerHTML = "";
      const widgetBox = document.createElement("div");
      widgetBox.id = "tv_chart_inner";
      widgetBox.style.width = "100%";
      widgetBox.style.height = "100%";
      elements.tvContainer.appendChild(widgetBox);

      new TradingView.widget({
        autosize: true,
        symbol: "OANDA:XAUUSD",
        interval: interval,
        timezone: "Asia/Jakarta",
        theme: "dark",
        style: "1",
        locale: "id",
        toolbar_bg: "#182026",
        enable_publishing: false,
        allow_symbol_change: true,
        save_image: true,
        container_id: "tv_chart_inner",
        hide_side_toolbar: false,
        withdateranges: true,
        details: true,
        hotlist: false,
        calendar: false,
        show_popup_button: true,
        popup_width: "1000",
        popup_height: "650",
        studies: [
          "MASimple@tv-basicstudies",
          "RSI@tv-basicstudies",
        ],
      });
      currentTvInterval = interval;
    })
    .catch((error) => {
      elements.tvContainer.innerHTML = `
        <div class="chart-empty">
          <p>TradingView API belum dapat dimuat: ${escapeHtml(error.message)}</p>
          <small>Periksa koneksi internet Anda atau beralih ke mode <strong>Feed MT5</strong>.</small>
          <button type="button" class="secondary-button" id="btn-tv-retry" style="margin-top: 10px;">Coba Lagi</button>
        </div>`;
      const retryBtn = elements.tvContainer.querySelector("#btn-tv-retry");
      if (retryBtn) {
        retryBtn.addEventListener("click", () => {
          initTradingView(interval);
        });
      }
    });
}

function setChartMode(mode) {
  state.chartMode = mode;
  document.querySelectorAll("[data-chart-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.chartMode === mode);
  });
  if (mode === "tv") {
    if (elements.tvContainer) elements.tvContainer.style.display = "block";
    if (elements.chart) elements.chart.style.display = "none";
    if (elements.priceZoomControls) elements.priceZoomControls.style.display = "none";
    if (elements.legendSourceStatus) {
      elements.legendSourceStatus.textContent = "● OANDA:XAUUSD Live via TradingView";
      elements.legendSourceStatus.className = "legend-source-status tv-live";
    }
    if (elements.chartNavHint) {
      elements.chartNavHint.textContent = "Grafik TradingView interaktif · Dilengkapi indikator teknikal & drawing tools";
    }
    elements.chartTimeLabel.textContent = `TradingView Live · ${tfAktif}`;
    elements.historyLabel.textContent = `TradingView Live · ${tfAktif}`;
    const targetInterval = TRADINGVIEW_INTERVALS[tfAktif] || "60";
    if (!elements.tvContainer.querySelector("iframe") || currentTvInterval !== targetInterval) {
      initTradingView(targetInterval);
    }
  } else {
    if (elements.tvContainer) elements.tvContainer.style.display = "none";
    if (elements.chart) elements.chart.style.display = "block";
    if (elements.priceZoomControls) elements.priceZoomControls.style.display = "inline-flex";
    if (elements.legendSourceStatus) {
      elements.legendSourceStatus.textContent = "● MT5 Local Bridge Feed";
      elements.legendSourceStatus.className = "legend-source-status mt5-feed";
    }
    if (elements.chartNavHint) {
      elements.chartNavHint.textContent = "Waktu WIB · Roda mouse: zoom samping · Tombol ＋/−: zoom harga atas/bawah · tarik chart: scroll";
    }
    elements.chartTimeLabel.textContent = `${tfAktif} · ${state.candles.length ? "MT5 Local" : "Gold Spot"}`;
    elements.historyLabel.textContent = state.candles.length
      ? `${state.candles.length} candle · ${tfAktif}`
      : `menunggu data ${tfAktif}`;
    redrawChartViewport();
  }
}

function setTimeframe(targetTf) {
  if (!targetTf) return;
  tfAktif = targetTf;
  chartView.bars = 60;
  chartView.fromLatest = 0;
  chartView.priceScale = 1;
  if (elements.footerTimeframe) elements.footerTimeframe.textContent = tfAktif;
  document.querySelectorAll("[data-timeframe]").forEach((item) => {
    item.classList.toggle("active", item.dataset.timeframe === tfAktif);
  });
  state.candles = [];
  state.indicators = null;
  elements.chart.innerHTML = `<div class="chart-empty"><p>menunggu data ${escapeHtml(tfAktif)}</p></div>`;

  if (state.chartMode === "tv") {
    const targetInterval = TRADINGVIEW_INTERVALS[tfAktif] || "60";
    elements.chartTimeLabel.textContent = `TradingView Live · ${tfAktif}`;
    elements.historyLabel.textContent = `TradingView Live · ${tfAktif}`;
    initTradingView(targetInterval);
  }

  fetchCandles();
}

document.querySelectorAll("[data-timeframe]").forEach((button) => {
  button.addEventListener("click", () => {
    setTimeframe(button.dataset.timeframe);
  });
});

document.querySelectorAll("[data-chart-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    setChartMode(button.dataset.chartMode);
  });
});

function refreshMarket() {
  fetchTick();
  fetchCandles();
  if (state.chartMode === "tv") {
    const targetInterval = TRADINGVIEW_INTERVALS[tfAktif] || "60";
    if (!elements.tvContainer.querySelector("iframe")) {
      initTradingView(targetInterval);
    }
  }
}

document.querySelector("#refresh-button").addEventListener("click", refreshMarket);
document.querySelector("#chart-refresh").addEventListener("click", refreshMarket);
elements.botToggle.addEventListener("click", toggleBot);
elements.botMode.addEventListener("change", changeBotMode);
bindChartNavigation();

let tradeHistoryData = [];
let tradeHistoryFilter = "all";

async function fetchTradeHistory() {
  try {
    const response = await fetch("http://127.0.0.1:5000/api/history", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    tradeHistoryData = Array.isArray(data.trades) ? data.trades : [];
    renderTradeHistory(data);
  } catch (err) {
    renderTradeHistoryFallback();
  }
}

function renderTradeHistory(data) {
  const summary = data.summary || {};
  const elTotal = document.querySelector("#history-total-trades");
  const elSplit = document.querySelector("#history-win-loss-split");
  const elWinRate = document.querySelector("#history-win-rate");
  const elProfit = document.querySelector("#history-total-profit");
  const elProfitStatus = document.querySelector("#history-pnl-status");
  const elPf = document.querySelector("#history-profit-factor");
  const tabBadgeHist = document.querySelector("#tab-badge-history");
  const tableBody = document.querySelector("#trade-history-table");

  if (elTotal) elTotal.textContent = String(summary.total_trades || 0);
  if (elSplit) elSplit.textContent = `${summary.wins || 0}W / ${summary.losses || 0}L`;
  if (elWinRate) elWinRate.textContent = `${Number(summary.win_rate || 0).toFixed(1)}%`;
  if (elPf) elPf.textContent = Number(summary.profit_factor || 0).toFixed(2);
  if (tabBadgeHist) tabBadgeHist.textContent = String(summary.total_trades || 0);

  const netPnl = Number(summary.total_profit || 0);
  if (elProfit) {
    elProfit.textContent = `${netPnl >= 0 ? "+" : ""}${formatMoney(netPnl)}`;
    elProfit.className = netPnl >= 0 ? "position-profit" : "position-loss";
  }
  if (elProfitStatus) {
    elProfitStatus.textContent = netPnl > 0 ? "Surplus Profit" : netPnl < 0 ? "Defisit Loss" : "Break-even";
  }

  const elAvgProfit = document.querySelector("#analytics-avg-profit");
  if (elAvgProfit) elAvgProfit.textContent = formatMoney(summary.avg_profit || 0);

  if (tradeHistoryData.length) {
    const profits = tradeHistoryData.map((t) => Number(t.profit) || 0);
    const maxWin = Math.max(0, ...profits);
    const maxLoss = Math.min(0, ...profits);
    const elMaxWin = document.querySelector("#analytics-max-win");
    const elMaxLoss = document.querySelector("#analytics-max-loss");
    if (elMaxWin) elMaxWin.textContent = `+${formatMoney(maxWin)}`;
    if (elMaxLoss) elMaxLoss.textContent = formatMoney(maxLoss);
  }

  let filtered = tradeHistoryData;
  if (tradeHistoryFilter === "win") {
    filtered = tradeHistoryData.filter((t) => Number(t.profit) > 0);
  } else if (tradeHistoryFilter === "loss") {
    filtered = tradeHistoryData.filter((t) => Number(t.profit) < 0);
  }

  if (!tableBody) return;

  if (filtered.length === 0) {
    tableBody.innerHTML = '<tr><td colspan="11" style="text-align:center; padding:16px; color:#8c9aa4;">Belum ada riwayat transaksi pada akun MetaTrader ini.</td></tr>';
    return;
  }

  tableBody.innerHTML = filtered.map((trade) => {
    const profit = Number(trade.profit) || 0;
    const isWin = profit >= 0;
    const pnlClass = isWin ? "history-pnl-win" : "history-pnl-loss";
    const statusBadge = isWin
      ? '<span class="status-pill win">WIN</span>'
      : '<span class="status-pill loss">LOSS</span>';
    const sideClass = (trade.side || "BUY").toLowerCase();

    return `<tr>
      <td>${escapeHtml(trade.closed_at || "—")}</td>
      <td>#${escapeHtml(String(trade.id || "—"))}</td>
      <td><strong>${escapeHtml(trade.symbol || "XAUUSD")}</strong></td>
      <td><span class="pos-side-badge ${sideClass}">${escapeHtml(trade.side || "—")}</span></td>
      <td>${formatNumber(trade.volume, 2)}</td>
      <td>${formatNumber(trade.open_price)}</td>
      <td>${formatNumber(trade.close_price)}</td>
      <td>${trade.sl ? formatNumber(trade.sl) : "—"} / ${trade.tp ? formatNumber(trade.tp) : "—"}</td>
      <td>${statusBadge}</td>
      <td class="${pnlClass}"><strong>${profit >= 0 ? "+" : ""}${formatMoney(profit)}</strong></td>
      <td><small>${escapeHtml(trade.exit_reason || "Target Selesai")}</small></td>
    </tr>`;
  }).join("");
}

function renderTradeHistoryFallback() {
  tradeHistoryData = [];
  renderTradeHistory({
    trades: [],
    summary: {
      total_trades: 0,
      wins: 0,
      losses: 0,
      win_rate: 0.0,
      total_profit: 0.0,
      gross_profit: 0.0,
      gross_loss: 0.0,
      profit_factor: 0.0,
      avg_profit: 0.0,
    },
  });
}

function exportHistoryToCsv() {
  if (!tradeHistoryData.length) {
    alert("Belum ada riwayat transaksi untuk diekspor.");
    return;
  }
  const headers = ["Waktu Selesai", "Tiket", "Simbol", "Arah", "Lot", "Harga Buka", "Harga Tutup", "SL", "TP", "Profit ($)", "Alasan Keluar"];
  const rows = tradeHistoryData.map((t) => [
    `"${t.closed_at || ""}"`,
    t.id || "",
    t.symbol || "XAUUSD",
    t.side || "",
    t.volume || 0,
    t.open_price || 0,
    t.close_price || 0,
    t.sl || "",
    t.tp || "",
    t.profit || 0,
    `"${t.exit_reason || ""}"`,
  ]);
  const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `XAU_Trade_History_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function setupToolboxTabs() {
  const tabs = document.querySelectorAll(".toolbox-tab");
  const panels = {
    positions: document.querySelector("#tab-content-positions"),
    history: document.querySelector("#tab-content-history"),
    analytics: document.querySelector("#tab-content-analytics"),
    logs: document.querySelector("#tab-content-logs"),
  };

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.tab;
      Object.entries(panels).forEach(([key, panel]) => {
        if (!panel) return;
        panel.style.display = key === target ? "block" : "none";
      });
      if (target === "history") {
        fetchTradeHistory();
      }
    });
  });

  document.querySelectorAll(".hist-filter-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".hist-filter-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      tradeHistoryFilter = btn.dataset.filter || "all";
      fetchTradeHistory();
    });
  });

  document.querySelector("#btn-export-csv")?.addEventListener("click", exportHistoryToCsv);
  document.querySelector("#btn-refresh-history")?.addEventListener("click", fetchTradeHistory);
  document.querySelector("#btn-clear-logs")?.addEventListener("click", () => {
    const list = document.querySelector("#terminal-logs-list");
    if (list) list.innerHTML = '<div class="log-entry info"><span class="log-time">[System]</span> Log dibersihkan.</div>';
  });

  const collapseBtn = document.querySelector("#btn-toolbox-collapse");
  const toolboxDock = document.querySelector(".toolbox-dock");
  if (collapseBtn && toolboxDock) {
    collapseBtn.addEventListener("click", () => {
      const isCollapsed = toolboxDock.classList.toggle("is-collapsed");
      collapseBtn.textContent = isCollapsed ? "▴" : "▾";
      collapseBtn.title = isCollapsed ? "Buka Toolbox" : "Ciutkan Toolbox";
    });
  }
}

function setupHudToggle() {
  const toggleBtn = document.querySelector("#overlay-toggle-btn");
  const overlay = document.querySelector("#chart-position-overlay");
  if (toggleBtn && overlay) {
    toggleBtn.addEventListener("click", () => {
      const isMin = overlay.classList.toggle("is-minimized");
      toggleBtn.textContent = isMin ? "▴" : "▾";
    });
  }
}

function updatePivotPoints(high, low, close) {
  if (!high || !low || !close) return;
  const pp = (high + low + close) / 3;
  const r1 = 2 * pp - low;
  const s1 = 2 * pp - high;
  const r2 = pp + (high - low);
  const s2 = pp - (high - low);

  const elR2 = document.querySelector("#pivot-r2");
  const elR1 = document.querySelector("#pivot-r1");
  const elPP = document.querySelector("#pivot-pp");
  const elS1 = document.querySelector("#pivot-s1");
  const elS2 = document.querySelector("#pivot-s2");

  if (elR2) elR2.textContent = formatNumber(r2);
  if (elR1) elR1.textContent = formatNumber(r1);
  if (elPP) elPP.textContent = formatNumber(pp);
  if (elS1) elS1.textContent = formatNumber(s1);
  if (elS2) elS2.textContent = formatNumber(s2);
}

function updateMarketClockAndSessions() {
  const now = new Date();
  const topClock = document.querySelector("#topbar-clock");
  const sessClock = document.querySelector("#session-clock");

  const wibTime = now.toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta" }) + " WIB";
  if (topClock) topClock.textContent = wibTime;
  if (sessClock) sessClock.textContent = wibTime;

  const utcHour = now.getUTCHours();
  const sydneyOpen = utcHour >= 22 || utcHour < 7;
  const tokyoOpen = utcHour >= 0 && utcHour < 9;
  const londonOpen = utcHour >= 8 && utcHour < 17;
  const nyOpen = utcHour >= 13 && utcHour < 22;

  function setPill(id, isOpen) {
    const el = document.querySelector(id);
    if (!el) return;
    el.classList.toggle("active", isOpen);
    const b = el.querySelector("b");
    if (b) {
      b.textContent = isOpen ? "Buka" : "Tutup";
      b.className = isOpen ? "s-open" : "s-closed";
    }
  }

  setPill("#session-sydney", sydneyOpen);
  setPill("#session-tokyo", tokyoOpen);
  setPill("#session-london", londonOpen);
  setPill("#session-newyork", nyOpen);
}

function setupRiskCalculator() {
  const calcBal = document.querySelector("#calc-balance");
  const calcRisk = document.querySelector("#calc-risk-pct");
  const calcSl = document.querySelector("#calc-sl-pips");
  const resLot = document.querySelector("#calc-result-lot");
  const resRisk = document.querySelector("#calc-result-risk");
  const syncBtn = document.querySelector("#calc-sync-btn");

  function recalculate() {
    const bal = Number(calcBal?.value) || 10000;
    const riskPct = Number(calcRisk?.value) || 1.0;
    const slPts = Number(calcSl?.value) || 25.0;

    const riskMoney = bal * (riskPct / 100);
    const lot = slPts > 0 ? riskMoney / (slPts * 100) : 0;

    if (resLot) resLot.textContent = `${lot.toFixed(2)} Lot`;
    if (resRisk) resRisk.textContent = `-$${riskMoney.toFixed(2)}`;
  }

  calcBal?.addEventListener("input", recalculate);
  calcRisk?.addEventListener("input", recalculate);
  calcSl?.addEventListener("input", recalculate);

  syncBtn?.addEventListener("click", () => {
    if (state.balance) {
      if (calcBal) calcBal.value = Math.round(state.balance);
      recalculate();
    }
  });

  recalculate();
}

function renderPriceLinesOverlay() {
  const overlaySvg = document.querySelector("#price-lines-svg");
  const chartWrap = document.querySelector("#chart-wrap");
  if (!overlaySvg || !chartWrap) return;

  const positions = state.positions || [];
  const currentPrice = state.tick?.bid || (state.candles.length ? state.candles.at(-1).close : null);

  if (!positions.length && !currentPrice) {
    overlaySvg.innerHTML = "";
    return;
  }

  const rect = chartWrap.getBoundingClientRect();
  const width = rect.width || chartWrap.clientWidth || 800;
  const height = rect.height || chartWrap.clientHeight || 500;
  const topPadding = 55;
  const bottomPadding = 35;
  const plotHeight = height - topPadding - bottomPadding;

  const allPrices = [];
  if (currentPrice) allPrices.push(Number(currentPrice));
  positions.forEach((p) => {
    if (p.open_price) allPrices.push(Number(p.open_price));
    if (p.sl && Number(p.sl) > 0) allPrices.push(Number(p.sl));
    if (p.tp && Number(p.tp) > 0) allPrices.push(Number(p.tp));
  });

  if (state.candles && state.candles.length) {
    const recent = state.candles.slice(-20);
    recent.forEach((c) => {
      allPrices.push(Number(c.high));
      allPrices.push(Number(c.low));
    });
  }

  const minPrice = Math.min(...allPrices);
  const maxPrice = Math.max(...allPrices);
  const range = maxPrice - minPrice;
  const margin = Math.max(range * 0.15, 3.0);
  const scaledMin = minPrice - margin;
  const scaledMax = maxPrice + margin;
  const priceSpan = scaledMax - scaledMin;

  const getY = (price) => {
    return topPadding + ((scaledMax - price) / priceSpan) * plotHeight;
  };

  let svgContent = `
    <defs>
      <filter id="glow-gold" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="0" stdDeviation="2" flood-color="#e2c276" flood-opacity="0.8"/>
      </filter>
      <filter id="glow-green" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="0" stdDeviation="2" flood-color="#46d6a3" flood-opacity="0.8"/>
      </filter>
      <filter id="glow-red" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="0" stdDeviation="2" flood-color="#fa7581" flood-opacity="0.8"/>
      </filter>
    </defs>
  `;

  positions.forEach((pos) => {
    const side = (pos.side || "BUY").toUpperCase();
    const isBuy = side === "BUY";
    const lineColor = isBuy ? "#46d6a3" : "#fa7581";
    const openPrice = Number(pos.open_price);
    const sl = Number(pos.sl);
    const tp = Number(pos.tp);

    if (openPrice > 0) {
      const yEntry = Math.round(getY(openPrice));
      const entryText = `${side} ${formatNumber(pos.volume, 2)} @ ${formatNumber(openPrice)}`;
      const priceText = formatNumber(openPrice);
      svgContent += `
        <g class="chart-price-line-group entry">
          <line x1="0" y1="${yEntry}" x2="${width - 70}" y2="${yEntry}" stroke="${lineColor}" stroke-width="1.6" filter="url(#glow-${isBuy ? 'green' : 'red'})"/>
          <rect x="12" y="${yEntry - 10}" width="155" height="19" rx="3" fill="#15212e" stroke="${lineColor}" stroke-width="1.2"/>
          <text x="20" y="${yEntry + 3.5}" fill="${lineColor}" font-size="9" font-weight="700" font-family="'Segoe UI', sans-serif">● ${escapeHtml(entryText)}</text>
          <rect x="${width - 68}" y="${yEntry - 9}" width="64" height="18" rx="2" fill="${lineColor}"/>
          <text x="${width - 36}" y="${yEntry + 3.5}" fill="#10171d" font-size="8.5" font-weight="800" text-anchor="middle" font-family="monospace">${priceText}</text>
        </g>
      `;
    }

    if (tp > 0) {
      const yTp = Math.round(getY(tp));
      const dist = Math.abs(tp - openPrice);
      const tpText = `TP: ${formatNumber(tp)} (+${dist.toFixed(2)} pts)`;
      svgContent += `
        <g class="chart-price-line-group tp">
          <line x1="0" y1="${yTp}" x2="${width - 70}" y2="${yTp}" stroke="#46d6a3" stroke-width="1.6" stroke-dasharray="6,4" filter="url(#glow-green)"/>
          <rect x="12" y="${yTp - 10}" width="165" height="19" rx="3" fill="#0d241c" stroke="#46d6a3" stroke-width="1.2"/>
          <text x="20" y="${yTp + 3.5}" fill="#46d6a3" font-size="9" font-weight="700" font-family="'Segoe UI', sans-serif">★ ${escapeHtml(tpText)}</text>
          <rect x="${width - 68}" y="${yTp - 9}" width="64" height="18" rx="2" fill="#46d6a3"/>
          <text x="${width - 36}" y="${yTp + 3.5}" fill="#08211b" font-size="8.5" font-weight="800" text-anchor="middle" font-family="monospace">${formatNumber(tp)}</text>
        </g>
      `;
    }

    if (sl > 0) {
      const ySl = Math.round(getY(sl));
      const dist = Math.abs(openPrice - sl);
      const slText = `SL: ${formatNumber(sl)} (-${dist.toFixed(2)} pts)`;
      svgContent += `
        <g class="chart-price-line-group sl">
          <line x1="0" y1="${ySl}" x2="${width - 70}" y2="${ySl}" stroke="#fa7581" stroke-width="1.6" stroke-dasharray="6,4" filter="url(#glow-red)"/>
          <rect x="12" y="${ySl - 10}" width="165" height="19" rx="3" fill="#2d1316" stroke="#fa7581" stroke-width="1.2"/>
          <text x="20" y="${ySl + 3.5}" fill="#fa7581" font-size="9" font-weight="700" font-family="'Segoe UI', sans-serif">⚠ ${escapeHtml(slText)}</text>
          <rect x="${width - 68}" y="${ySl - 9}" width="64" height="18" rx="2" fill="#fa7581"/>
          <text x="${width - 36}" y="${ySl + 3.5}" fill="#28090c" font-size="8.5" font-weight="800" text-anchor="middle" font-family="monospace">${formatNumber(sl)}</text>
        </g>
      `;
    }
  });

  if (currentPrice > 0) {
    const yLive = Math.round(getY(currentPrice));
    svgContent += `
      <g class="chart-price-line-group live">
        <line x1="0" y1="${yLive}" x2="${width - 75}" y2="${yLive}" stroke="#00e5ff" stroke-width="1.2" stroke-dasharray="3,3"/>
        <rect x="${width - 74}" y="${yLive - 9}" width="70" height="18" rx="2" fill="#00e5ff"/>
        <text x="${width - 39}" y="${yLive + 3.5}" fill="#00353d" font-size="8.5" font-weight="800" text-anchor="middle" font-family="monospace">${formatNumber(currentPrice)} ●</text>
      </g>
    `;
  }

  overlaySvg.innerHTML = svgContent;
}

function setupTradeExecution() {
  const lotInput = document.querySelector("#trade-lot");
  const slInput = document.querySelector("#trade-sl-pts");
  const tpInput = document.querySelector("#trade-tp-pts");
  const btnBuy = document.querySelector("#btn-trade-buy");
  const btnSell = document.querySelector("#btn-trade-sell");
  const btnCloseAll = document.querySelector("#btn-trade-close-all");
  const feedback = document.querySelector("#trade-exec-feedback");
  const btnMinus = document.querySelector("#btn-lot-minus");
  const btnPlus = document.querySelector("#btn-lot-plus");

  btnMinus?.addEventListener("click", () => {
    let val = parseFloat(lotInput.value) || 0.10;
    val = Math.max(0.01, Math.round((val - 0.01) * 100) / 100);
    lotInput.value = val.toFixed(2);
  });

  btnPlus?.addEventListener("click", () => {
    let val = parseFloat(lotInput.value) || 0.10;
    val = Math.round((val + 0.01) * 100) / 100;
    lotInput.value = val.toFixed(2);
  });

  async function executeOrder(action) {
    const volume = parseFloat(lotInput?.value) || 0.10;
    const slPts = parseFloat(slInput?.value) || 0.0;
    const tpPts = parseFloat(tpInput?.value) || 0.0;

    if (feedback) {
      feedback.textContent = `Mengirim order ${action} ${volume.toFixed(2)} Lot...`;
      feedback.style.color = "#8c9aa4";
    }

    try {
      const response = await fetch("http://127.0.0.1:5000/api/trade/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          volume,
          sl_points: slPts,
          tp_points: tpPts,
        }),
      });
      const res = await response.json();
      if (!response.ok) throw new Error(res.error || `HTTP ${response.status}`);
      if (feedback) {
        feedback.textContent = `Order ${action} ${volume.toFixed(2)} Lot terkirim ke MetaTrader 5!`;
        feedback.style.color = "#46d6a3";
      }
      fetchPortfolio();
      setTimeout(fetchPortfolio, 1000);
    } catch (err) {
      if (feedback) {
        feedback.textContent = `Gagal order: ${err.message}`;
        feedback.style.color = "#fa7581";
      }
    }
  }

  btnBuy?.addEventListener("click", () => executeOrder("BUY"));
  btnSell?.addEventListener("click", () => executeOrder("SELL"));

  async function closePositions(ticket = null) {
    if (feedback) {
      feedback.textContent = ticket ? `Menutup posisi #${ticket}...` : "Menutup semua posisi di MT5...";
      feedback.style.color = "#8c9aa4";
    }
    try {
      const response = await fetch("http://127.0.0.1:5000/api/trade/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket }),
      });
      const res = await response.json();
      if (!response.ok) throw new Error(res.error || `HTTP ${response.status}`);
      if (feedback) {
        feedback.textContent = ticket ? `Posisi #${ticket} berhasil ditutup!` : `Semua posisi berhasil ditutup (${res.closed_positions || 0} deal)!`;
        feedback.style.color = "#46d6a3";
      }
      fetchPortfolio();
      fetchTradeHistory();
      setTimeout(fetchPortfolio, 1000);
      setTimeout(fetchTradeHistory, 1500);
    } catch (err) {
      if (feedback) {
        feedback.textContent = `Gagal menutup: ${err.message}`;
        feedback.style.color = "#fa7581";
      }
    }
  }

  btnCloseAll?.addEventListener("click", () => closePositions(null));

  document.querySelector("#portfolio-positions")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".btn-pos-close");
    if (btn) {
      const ticket = btn.dataset.ticket;
      closePositions(ticket);
    }
  });
}

function setupChartFullscreen() {
  const btn = document.querySelector("#btn-chart-fullscreen");
  const chartPanel = document.querySelector(".chart-panel");
  if (!btn || !chartPanel) return;

  const toggleFullscreen = () => {
    const isFull = chartPanel.classList.toggle("is-fullscreen-chart");
    btn.textContent = isFull ? "✕ Keluar Layar Penuh" : "⛶ Layar Penuh";
    btn.title = isFull ? "Kembalikan Ukuran Normal (Esc)" : "Maksimalkan Grafik Layar Penuh";
    if (state.chartMode === "tv") {
      const targetInterval = TRADINGVIEW_INTERVALS[tfAktif] || "60";
      initTradingView(targetInterval);
    } else {
      redrawChartViewport();
    }
  };

  btn.addEventListener("click", toggleFullscreen);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && chartPanel.classList.contains("is-fullscreen-chart")) {
      toggleFullscreen();
    }
  });
}

setChartMode("mt5");
setupChartFullscreen();
setupToolboxTabs();
setupHudToggle();
setupRiskCalculator();
setupTradeExecution();
updateMarketClockAndSessions();
refreshMarket();
fetchPortfolio();
fetchBotStatus();
fetchTradeHistory();

window.setInterval(fetchTick, 1_000);
window.setInterval(updateMarketClockAndSessions, 1_000);
window.setInterval(fetchCandles, 5_000);
window.setInterval(fetchPortfolio, 5_000);
window.setInterval(fetchBotStatus, 5_000);
window.setInterval(fetchTradeHistory, 10_000);
