const state = {
  companies: [],
  prices: new Map(),
  view: "all",
  query: "",
  visibleCount: 50,
  selectedSymbol: null,
};

const elements = {
  status: document.querySelector("#market-status"),
  statusDot: document.querySelector("#status-dot"),
  updatedAt: document.querySelector("#updated-at"),
  companiesCount: document.querySelector("#companies-count"),
  quotesCount: document.querySelector("#quotes-count"),
  candidateCount: document.querySelector("#candidate-count"),
  search: document.querySelector("#search-input"),
  stocksBody: document.querySelector("#stocks-body"),
  resultsLabel: document.querySelector("#results-label"),
  loadMore: document.querySelector("#load-more"),
  detail: document.querySelector("#detail-panel"),
};

function formatNumber(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return "—";
  }
  return new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(Number(value));
}

function formatPrice(value) {
  return value === null || value === undefined
    ? "—"
    : `Rp ${formatNumber(value, 2)}`;
}

function formatPercent(value) {
  if (value === null || value === undefined) return "—";
  const numeric = Number(value);
  return `${numeric > 0 ? "+" : ""}${formatNumber(numeric, 2)}%`;
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : new Intl.DateTimeFormat("id-ID", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Jakarta",
      }).format(date);
}

function setStatus(message, healthy = true) {
  elements.status.textContent = message;
  elements.statusDot.classList.toggle("offline", !healthy);
}

async function fetchJson(url) {
  const response = await fetch(url, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

async function refreshMarket() {
  setStatus("Memperbarui feed GoAPI…");
  try {
    const [companyData, priceData] = await Promise.all([
      fetchJson("/api/companies"),
      fetchJson("/api/prices"),
    ]);
    state.companies = companyData.companies;
    state.prices = new Map(priceData.prices.map((quote) => [quote.symbol, quote]));
    elements.companiesCount.textContent = formatNumber(state.companies.length, 0);
    elements.quotesCount.textContent = formatNumber(state.prices.size, 0);
    elements.updatedAt.textContent = `Diterima ${formatTimestamp(priceData.as_of)} WIB`;
    setStatus("Feed GoAPI terhubung");
    renderStocks();
  } catch (error) {
    setStatus("Feed GoAPI tidak tersedia", false);
    showError(error.message);
  }
}

function visibleStocks() {
  const query = state.query.trim().toLowerCase();
  const candidates = state.companies.filter((company) => {
    const quote = state.prices.get(company.symbol);
    if (state.view === "momentum" && !(quote && quote.change_pct > 0)) return false;
    return (
      !query ||
      company.symbol.toLowerCase().includes(query) ||
      String(company.name).toLowerCase().includes(query)
    );
  });
  if (state.view === "momentum") {
    candidates.sort(
      (left, right) =>
        (state.prices.get(right.symbol)?.change_pct || 0) -
        (state.prices.get(left.symbol)?.change_pct || 0),
    );
  }
  return candidates;
}

function renderStocks() {
  const stocks = visibleStocks();
  elements.candidateCount.textContent = formatNumber(
    state.companies.filter((company) => {
      const quote = state.prices.get(company.symbol);
      return quote && quote.change_pct > 0;
    }).length,
    0,
  );
  const page = stocks.slice(0, state.visibleCount);
  elements.resultsLabel.textContent = `${formatNumber(stocks.length, 0)} saham`;
  elements.loadMore.hidden = page.length >= stocks.length;

  if (!page.length) {
    elements.stocksBody.innerHTML =
      `<tr><td colspan="5" class="empty-state">${state.companies.length ? "Tidak ada saham yang cocok dengan pencarian." : "Daftar saham belum tersedia."}</td></tr>`;
    return;
  }

  elements.stocksBody.innerHTML = page
    .map((company) => {
      const quote = state.prices.get(company.symbol);
      const changeClass =
        quote?.change_pct > 0
          ? "positive"
          : quote?.change_pct < 0
            ? "negative"
            : "muted";
      const selected = state.selectedSymbol === company.symbol ? "selected" : "";
      return `<tr class="stock-row ${selected}" data-symbol="${escapeHtml(company.symbol)}">
        <td><span class="ticker">${escapeHtml(company.symbol)}</span><span class="company-name">${escapeHtml(company.name)}</span></td>
        <td class="price-cell">${formatPrice(quote?.price)}</td>
        <td><span class="change ${changeClass}">${formatPercent(quote?.change_pct)}</span></td>
        <td class="volume-cell">${formatNumber(quote?.volume, 0)}</td>
        <td><button class="row-action" data-open="${escapeHtml(company.symbol)}" aria-label="Analisa ${escapeHtml(company.symbol)}">›</button></td>
      </tr>`;
    })
    .join("");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function indicatorCard(label, value, suffix = "") {
  const formatted = value === null || value === undefined ? "—" : formatNumber(value);
  return `<div class="indicator-card"><span>${label}</span><strong>${formatted}${value === null || value === undefined ? "" : suffix}</strong></div>`;
}

function renderChart(candles) {
  const values = candles.map((candle) => candle.close);
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const range = maximum - minimum || 1;
  const points = values
    .map((value, index) => {
      const x = (index / Math.max(values.length - 1, 1)) * 100;
      const y = 92 - ((value - minimum) / range) * 82;
      return `${x},${y}`;
    })
    .join(" ");
  return `<svg class="price-chart" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Grafik harga penutupan historis">
    <defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#46d6a3" stop-opacity=".24"/><stop offset="100%" stop-color="#46d6a3" stop-opacity="0"/></linearGradient></defs>
    <polygon points="0,100 ${points} 100,100" fill="url(#chart-fill)"/>
    <polyline points="${points}" fill="none" stroke="#46d6a3" stroke-width="1.2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

async function selectStock(symbol) {
  state.selectedSymbol = symbol;
  renderStocks();
  elements.detail.innerHTML = `<div class="loading-detail"><span class="spinner"></span><p>Mengambil profil dan histori ${escapeHtml(symbol)}…</p></div>`;
  try {
    const data = await fetchJson(`/api/analysis?symbol=${encodeURIComponent(symbol)}`);
    renderAnalysis(data);
  } catch (error) {
    elements.detail.innerHTML = `<div class="error-card"><p class="eyebrow">ANALISA TIDAK TERSEDIA</p><h2>${escapeHtml(symbol)}</h2><p>${escapeHtml(error.message)}</p><button class="secondary-button" id="retry-analysis">Coba lagi</button></div>`;
    document.querySelector("#retry-analysis").addEventListener("click", () => selectStock(symbol));
  }
}

function renderAnalysis(data) {
  const quote = state.prices.get(data.symbol);
  const indicators = data.indicators;
  const signalText = {
    bullish: "Teknikal positif",
    watch: "Perlu konfirmasi",
    caution: "Waspada",
  }[data.signal] || "Belum cukup data";
  const signalClass = data.signal || "watch";
  elements.detail.innerHTML = `<div class="analysis-content">
    <div class="analysis-topline"><span class="eyebrow">RINGKASAN EMITEN</span><span class="signal-badge ${signalClass}">${signalText}</span></div>
    <h2>${escapeHtml(data.symbol)}</h2>
    <p class="detail-name">${escapeHtml(data.name)}${data.sector ? ` · ${escapeHtml(data.sector)}` : ""}</p>
    <div class="detail-price">${formatPrice(quote?.price ?? data.candles.at(-1)?.close)} <span class="${quote?.change_pct > 0 ? "positive" : quote?.change_pct < 0 ? "negative" : ""}">${formatPercent(quote?.change_pct)}</span></div>
    ${renderChart(data.candles)}
    <div class="chart-caption"><span>${escapeHtml(String(data.candles[0]?.date || "Awal histori"))}</span><span>Penutupan historis</span><span>${escapeHtml(String(data.candles.at(-1)?.date || "Terbaru"))}</span></div>
    <div class="section-title"><h3>Indikator teknikal</h3><span>${formatNumber(indicators.history_count, 0)} titik histori</span></div>
    <div class="indicator-grid">
      ${indicatorCard("SMA 20", indicators.sma20)}
      ${indicatorCard("SMA 50", indicators.sma50)}
      ${indicatorCard("RSI 14", indicators.rsi14)}
      ${indicatorCard("MACD", indicators.macd)}
      ${indicatorCard("Garis sinyal", indicators.macd_signal)}
      ${indicatorCard("Volatilitas tahunan", indicators.volatility_annual_pct, "%")}
    </div>
    <div class="insight-card"><span class="insight-mark">✳</span><div><strong>Asisten analisa teknikal</strong><p>${escapeHtml(data.summary)}</p><small>Sinyal berbasis aturan indikator historis, bukan rekomendasi beli atau jual.</small></div></div>
    <p class="analysis-time">Analisa dihitung ${formatTimestamp(data.as_of)} WIB. Harga terkini mengikuti feed GoAPI.</p>
  </div>`;
}

function showError(message) {
  elements.stocksBody.innerHTML = `<tr><td colspan="5" class="empty-state error-text">${escapeHtml(message)}</td></tr>`;
  elements.resultsLabel.textContent = "Data belum tersedia";
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((item) => {
      item.classList.remove("active");
      item.setAttribute("aria-selected", "false");
    });
    tab.classList.add("active");
    tab.setAttribute("aria-selected", "true");
    state.view = tab.dataset.view;
    state.visibleCount = 50;
    renderStocks();
  });
});

elements.search.addEventListener("input", () => {
  state.query = elements.search.value;
  state.visibleCount = 50;
  renderStocks();
});

elements.stocksBody.addEventListener("click", (event) => {
  const button = event.target.closest("[data-open]");
  const row = event.target.closest("[data-symbol]");
  const symbol = button?.dataset.open || row?.dataset.symbol;
  if (symbol) selectStock(symbol);
});

elements.loadMore.addEventListener("click", () => {
  state.visibleCount += 50;
  renderStocks();
});

document.querySelector("#refresh-button").addEventListener("click", refreshMarket);
refreshMarket();
window.setInterval(refreshMarket, 60_000);
