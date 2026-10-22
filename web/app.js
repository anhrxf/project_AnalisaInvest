import {
  DEFAULT_SCREENERS,
  FIELD_DEFINITIONS,
  OPERATORS,
  runScreener,
} from "./screener-engine.js";

const state = {
  companies: [],
  prices: new Map(),
  view: "all",
  query: "",
  screeners: structuredClone(DEFAULT_SCREENERS),
  selectedScreenerId: DEFAULT_SCREENERS[0].id,
  resultView: "matches",
  screenResults: new Map(),
  watchlist: new Set(),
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
  stockTable: document.querySelector("#stock-table-panel"),
  screenerPanel: document.querySelector("#screener-panel"),
  presetSelect: document.querySelector("#preset-select"),
  presetTitle: document.querySelector("#preset-title"),
  presetDescription: document.querySelector("#preset-description"),
  timeWindow: document.querySelector("#time-window"),
  timeWarning: document.querySelector("#time-warning"),
  dataWarning: document.querySelector("#data-warning"),
  ruleMode: document.querySelector("#rule-mode"),
  rulesEditor: document.querySelector("#rules-editor"),
  screenStatus: document.querySelector("#screen-status"),
  screenerResults: document.querySelector("#screener-results"),
};

const fieldNames = new Map(FIELD_DEFINITIONS);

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
    renderScreenerConfiguration();
  } catch (error) {
    setStatus("Feed GoAPI tidak tersedia", false);
    showError(error.message);
  }
}

function visibleStocks() {
  const query = state.query.trim().toLowerCase();
  const candidates = state.companies.filter((company) => {
    return (
      !query ||
      company.symbol.toLowerCase().includes(query) ||
      String(company.name).toLowerCase().includes(query)
    );
  });
  return candidates;
}

function renderStocks() {
  elements.stockTable.hidden = state.view !== "all";
  elements.screenerPanel.hidden = state.view !== "screener";
  if (state.view === "screener") return;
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

function getScreener() {
  return state.screeners.find((screener) => screener.id === state.selectedScreenerId);
}

function getStocksForScreening() {
  return state.companies.map((company) => {
    const quote = state.prices.get(company.symbol) ?? {};
    return {
      ...quote,
      symbol: company.symbol,
      name: company.name,
      sector: company.sector,
      priceChange: quote.change_pct,
      value: quote.value,
      netForeignBuySell: quote.netForeignBuySell,
      bandarAccumDist: quote.bandarAccumDist,
    };
  });
}

function availableFields(stocks) {
  return new Set(
    FIELD_DEFINITIONS
      .filter(([field]) => stocks.some((stock) => Number.isFinite(stock[field])))
      .map(([field]) => field),
  );
}

function timeWindowIsActive(timeWindow) {
  if (!timeWindow) return true;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const current = Number(parts.find((part) => part.type === "hour").value) * 60 +
    Number(parts.find((part) => part.type === "minute").value);
  const [startText, endText] = timeWindow.split("-");
  const toMinutes = (text) => {
    const [hour, minute] = text.split(":").map(Number);
    return hour * 60 + minute;
  };
  return current >= toMinutes(startText) && current <= toMinutes(endText);
}

function renderScreenerConfiguration() {
  const screener = getScreener();
  if (!screener) return;
  const stocks = getStocksForScreening();
  const available = availableFields(stocks);
  const availability = runScreener(screener, stocks);
  const requiredFields = new Set(
    screener.rules.flatMap((rule) =>
      rule.compareField ? [rule.field, rule.compareField] : [rule.field],
    ),
  );
  const unavailable = FIELD_DEFINITIONS
    .filter(([field]) => requiredFields.has(field) && !available.has(field))
    .map(([, label]) => label);
  elements.dataWarning.classList.toggle("all-available", unavailable.length === 0);
  elements.dataWarning.textContent = unavailable.length
    ? `Field untuk preset ini yang tidak tersedia: ${unavailable.join(", ")}. Rule terkait dinonaktifkan otomatis; hasil hanya memakai aturan aktif.`
    : "Field yang diperlukan preset ini tersedia dari feed saat ini.";
  elements.presetTitle.textContent = screener.name;
  elements.presetDescription.textContent = screener.description;
  elements.ruleMode.textContent = screener.mode === "MIN_MATCH"
    ? `Lolos jika minimal ${screener.minMatch} aturan terpenuhi`
    : "Semua aturan aktif harus terpenuhi";
  elements.timeWindow.hidden = !screener.timeWindow;
  elements.timeWindow.textContent = screener.timeWindow
    ? `Jam ideal ${screener.timeWindow} WIB`
    : "";
  elements.timeWarning.hidden = !screener.timeWindow || timeWindowIsActive(screener.timeWindow);
  elements.timeWarning.textContent = screener.timeWindow
    ? `Di luar jam ideal ${screener.timeWindow} WIB. Screener tetap dapat dijalankan; hasil mengikuti data yang tersedia.`
    : "";
  elements.rulesEditor.innerHTML = screener.rules.length
    ? screener.rules.map((rule, index) => renderRuleEditor(rule, index, available)).join("")
    : `<p class="empty-rules">Belum ada aturan. Tambahkan aturan untuk menyaring saham.</p>`;

  const saved = state.screenResults.get(screener.id);
  if (!saved) {
    renderScreenerResults(availability, false);
  } else {
    renderScreenerResults(saved.result, true);
  }
}

function renderRuleEditor(rule, index, available) {
  const fieldOptions = FIELD_DEFINITIONS.map(([field, label]) =>
    `<option value="${field}" ${field === rule.field ? "selected" : ""} ${!available.has(field) && field !== rule.field ? "disabled" : ""}>${escapeHtml(label)}${available.has(field) ? "" : " (tidak tersedia)"}</option>`,
  ).join("");
  const compareOptions = FIELD_DEFINITIONS.map(([field, label]) =>
    `<option value="${field}" ${field === rule.compareField ? "selected" : ""} ${!available.has(field) && field !== rule.compareField ? "disabled" : ""}>${escapeHtml(label)}${available.has(field) ? "" : " (tidak tersedia)"}</option>`,
  ).join("");
  return `<div class="rule-row" data-rule-index="${index}">
    <select class="rule-field" aria-label="Indikator aturan">${fieldOptions}</select>
    <select class="rule-operator" aria-label="Operator aturan">${OPERATORS.map((operator) => `<option value="${operator}" ${rule.operator === operator ? "selected" : ""}>${operator}</option>`).join("")}</select>
    ${rule.compareField
      ? `<input class="rule-multiplier" type="number" step="0.01" value="${rule.multiplier}" aria-label="Pengali indikator pembanding"><span class="rule-times">x</span><select class="rule-compare" aria-label="Indikator pembanding">${compareOptions}</select>`
      : `<input class="rule-value" type="number" step="any" value="${rule.value ?? ""}" aria-label="Nilai aturan">`}
    <button class="toggle-compare" type="button" data-toggle-compare="${index}">${rule.compareField ? "Pakai nilai" : "Bandingkan field"}</button>
    <button class="remove-rule" type="button" data-remove-rule="${index}" aria-label="Hapus aturan">Hapus</button>
  </div>`;
}

function renderScreenerResults(outcome, fromSaved) {
  const results = outcome?.[state.resultView] ?? [];
  const colspan = 11;
  if (outcome?.blockedReason) {
    const message = outcome.blockedReason === "not-enough-available-rules"
      ? `Preset memerlukan ${outcome.requiredMatches} aturan aktif, tetapi hanya ${outcome.activeRuleCount} aturan memiliki data. Ubah aturan atau periksa cakupan feed.`
      : "Belum ada aturan aktif dengan data yang tersedia. Atur rule memakai indikator yang tersedia atau periksa feed.";
    elements.screenerResults.innerHTML = `<tr><td colspan="${colspan}" class="empty-state">${escapeHtml(message)}</td></tr>`;
    elements.screenStatus.textContent = outcome.disabledRules.length
      ? `${outcome.disabledRules.length} aturan dinonaktifkan karena datanya tidak tersedia.`
      : "";
    return;
  }

  const sourceText = fromSaved && state.resultView === "matches" && results.length
    ? `Hasil tersimpan · ${formatTimestamp(outcome.savedAt)}`
    : `${formatNumber(results.length, 0)} saham ${state.resultView === "matches" ? "lolos" : "nyaris lolos"}`;
  elements.screenStatus.textContent = [
    sourceText,
    outcome.disabledRules.length
      ? `${outcome.disabledRules.length} aturan dinonaktifkan karena datanya tidak tersedia`
      : "",
  ].filter(Boolean).join(" · ");
  if (!results.length) {
    elements.screenerResults.innerHTML = `<tr><td colspan="${colspan}" class="empty-state">${state.resultView === "matches" ? "Tidak ada saham yang memenuhi aturan aktif." : "Tidak ada saham yang nyaris lolos."}</td></tr>`;
    return;
  }

  elements.screenerResults.innerHTML = results.slice(0, 100).map((result) => {
    const stock = result.stock;
    const failed = result.failedRules.map(({ rule }) => describeRule(rule)).join("; ");
    const isWatched = state.watchlist.has(stock.symbol);
    return `<tr class="screen-result-row" data-symbol="${escapeHtml(stock.symbol)}">
      <td><strong>${escapeHtml(stock.symbol)}</strong></td>
      <td>${escapeHtml(stock.name ?? stock.symbol)}</td>
      <td>${formatPrice(stock.price)}</td>
      <td class="${stock.priceChange > 0 ? "positive" : stock.priceChange < 0 ? "negative" : ""}">${formatPercent(stock.priceChange)}</td>
      <td>${formatNumber(stock.volume, 0)}</td>
      <td>${formatNumber(stock.value, 0)}</td>
      <td>${formatNumber(stock.netForeignBuySell, 0)}</td>
      <td>${formatNumber(stock.bandarAccumDist, 0)}</td>
      <td>${result.passedCount}/${outcome.activeRuleCount}</td>
      <td class="failed-rules">${failed ? escapeHtml(failed) : "—"}</td>
      <td><button class="watchlist-toggle ${isWatched ? "is-watched" : ""}" type="button" data-watch="${escapeHtml(stock.symbol)}">${isWatched ? "Tersimpan" : "Tambah"}</button></td>
    </tr>`;
  }).join("");
}

function describeRule(rule) {
  const field = fieldNames.get(rule.field) ?? rule.field;
  if (rule.compareField) {
    const comparedField = fieldNames.get(rule.compareField) ?? rule.compareField;
    return `${field} ${rule.operator} ${rule.multiplier}x ${comparedField}`;
  }
  return `${field} ${rule.operator} ${formatNumber(rule.value)}`;
}

function runSelectedScreener() {
  const screener = getScreener();
  const outcome = runScreener(screener, getStocksForScreening());
  outcome.savedAt = new Date().toISOString();
  state.screenResults.set(screener.id, { result: outcome, savedAt: outcome.savedAt });
  try {
    localStorage.setItem(
      `analisa-invest:screener:${screener.id}`,
      JSON.stringify({
        result: {
          ...outcome,
          matches: outcome.matches.slice(0, 100),
          nearMisses: outcome.nearMisses.slice(0, 100),
        },
        savedAt: outcome.savedAt,
      }),
    );
  } catch (error) {
    elements.screenStatus.textContent = `Tidak dapat menyimpan hasil di browser: ${error.message}`;
  }
  renderScreenerResults(outcome, false);
}

function loadSavedScreenerResults() {
  for (const screener of state.screeners) {
    const stored = localStorage.getItem(`analisa-invest:screener:${screener.id}`);
    if (!stored) continue;
    try {
      state.screenResults.set(screener.id, JSON.parse(stored));
    } catch {
      elements.screenStatus.textContent = `Hasil tersimpan untuk ${screener.name} tidak valid dan diabaikan.`;
    }
  }
}

function loadWatchlist() {
  try {
    const stored = JSON.parse(localStorage.getItem("analisa-invest:watchlist") ?? "[]");
    if (Array.isArray(stored)) state.watchlist = new Set(stored.filter((item) => typeof item === "string"));
  } catch {
    elements.screenStatus.textContent = "Watchlist tersimpan tidak valid; daftar kosong digunakan.";
  }
}

function toggleWatchlist(symbol) {
  if (state.watchlist.has(symbol)) state.watchlist.delete(symbol);
  else state.watchlist.add(symbol);
  try {
    localStorage.setItem("analisa-invest:watchlist", JSON.stringify([...state.watchlist]));
  } catch (error) {
    elements.screenStatus.textContent = `Tidak dapat menyimpan watchlist: ${error.message}`;
  }
  const saved = state.screenResults.get(state.selectedScreenerId);
  if (saved) renderScreenerResults(saved.result, true);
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
    if (state.view === "screener") renderScreenerConfiguration();
  });
});

for (const screener of state.screeners) {
  const option = document.createElement("option");
  option.value = screener.id;
  option.textContent = screener.name;
  elements.presetSelect.append(option);
}

elements.presetSelect.addEventListener("change", () => {
  state.selectedScreenerId = elements.presetSelect.value;
  state.resultView = "matches";
  document.querySelectorAll(".result-tab").forEach((tab) => {
    const selected = tab.dataset.resultView === state.resultView;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
  });
  renderScreenerConfiguration();
});

elements.rulesEditor.addEventListener("change", (event) => {
  const row = event.target.closest("[data-rule-index]");
  if (!row) return;
  const rule = getScreener().rules[Number(row.dataset.ruleIndex)];
  if (event.target.matches(".rule-field")) rule.field = event.target.value;
  if (event.target.matches(".rule-operator")) rule.operator = event.target.value;
  if (event.target.matches(".rule-value")) rule.value = Number(event.target.value);
  if (event.target.matches(".rule-multiplier")) rule.multiplier = Number(event.target.value);
  if (event.target.matches(".rule-compare")) rule.compareField = event.target.value;
  renderScreenerConfiguration();
});

elements.rulesEditor.addEventListener("click", (event) => {
  const remove = event.target.closest("[data-remove-rule]");
  const toggle = event.target.closest("[data-toggle-compare]");
  const screener = getScreener();
  if (remove) {
    screener.rules.splice(Number(remove.dataset.removeRule), 1);
    renderScreenerConfiguration();
  }
  if (toggle) {
    const rule = screener.rules[Number(toggle.dataset.toggleCompare)];
    if (rule.compareField) {
      rule.value = 1;
      rule.compareField = null;
      rule.multiplier = 1;
    } else {
      rule.compareField = "price";
      rule.multiplier = 1;
    }
    renderScreenerConfiguration();
  }
});

document.querySelector("#add-rule").addEventListener("click", () => {
  const screener = getScreener();
  screener.rules.push({
    id: `custom-${Date.now()}`,
    field: "priceChange",
    operator: ">=",
    value: 0,
    compareField: null,
    multiplier: 1,
    editable: true,
  });
  renderScreenerConfiguration();
});

document.querySelector("#run-screener").addEventListener("click", runSelectedScreener);

document.querySelectorAll(".result-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    state.resultView = tab.dataset.resultView;
    document.querySelectorAll(".result-tab").forEach((item) => {
      const selected = item === tab;
      item.classList.toggle("active", selected);
      item.setAttribute("aria-selected", String(selected));
    });
    const saved = state.screenResults.get(state.selectedScreenerId);
    if (saved) renderScreenerResults(saved.result, true);
  });
});

elements.screenerResults.addEventListener("click", (event) => {
  const watchButton = event.target.closest("[data-watch]");
  if (watchButton) {
    event.stopPropagation();
    toggleWatchlist(watchButton.dataset.watch);
    return;
  }
  const row = event.target.closest("[data-symbol]");
  if (row) selectStock(row.dataset.symbol);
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
loadSavedScreenerResults();
loadWatchlist();
renderScreenerConfiguration();
refreshMarket();
window.setInterval(refreshMarket, 60_000);
