export const FIELD_DEFINITIONS = [
  ["price", "Harga"],
  ["openPrice", "Harga pembukaan"],
  ["lowPrice", "Harga terendah"],
  ["highPrice", "Harga tertinggi"],
  ["priceChange", "Perubahan harga (%)"],
  ["weekReturn1", "Return mingguan (%)"],
  ["nearHigh52w", "Jarak dari puncak 52 minggu (%)"],
  ["priceMA5", "MA harga 5 hari"],
  ["priceMA20", "MA harga 20 hari"],
  ["priceMA50", "MA harga 50 hari"],
  ["priceMA200", "MA harga 200 hari"],
  ["volume", "Volume"],
  ["volumeMA5", "MA volume 5 hari"],
  ["volumeMA20", "MA volume 20 hari"],
  ["volumeChange1d", "Perubahan volume (%)"],
  ["value", "Nilai transaksi"],
  ["valueMA5", "MA nilai 5 hari"],
  ["valueMA20", "MA nilai 20 hari"],
  ["frequency", "Frekuensi transaksi"],
  ["rsi14", "RSI 14"],
  ["macd12_26", "MACD 12/26"],
  ["relativeStrength", "Relative strength"],
  ["bandarValue", "Nilai bandar"],
  ["bandarValueMA20", "MA nilai bandar 20 hari"],
  ["bandarAccumDist", "Akumulasi/distribusi bandar"],
  ["foreignFlow", "Arus dana asing"],
  ["foreignFlowMA20", "MA arus dana asing 20 hari"],
  ["netForeignBuySell", "Net foreign buy/sell"],
  ["roe_ttm", "ROE TTM (%)"],
  ["netProfitMargin_ttm", "Net profit margin TTM (%)"],
  ["marketCap", "Kapitalisasi pasar"],
  ["pbv", "PBV"],
];

function rule(id, field, operator, value, options = {}) {
  return {
    id,
    field,
    operator,
    value,
    compareField: options.compareField ?? null,
    multiplier: options.multiplier ?? 1,
    editable: true,
  };
}

export const DEFAULT_SCREENERS = [
  {
    id: "open-low",
    name: "Open Low",
    description: "Mencari harga pembukaan yang berada dekat harga terendah hari ini.",
    timeWindow: "09:15-10:30",
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("open-near-low", "openPrice", "<=", 1.01, {
        compareField: "lowPrice",
        multiplier: 1.01,
      }),
      rule("open-positive", "priceChange", ">=", 0),
    ],
  },
  {
    id: "silent-runner",
    name: "Silent Runner",
    description: "Mencari kenaikan aktivitas volume dengan harga di atas rata-rata pendek.",
    timeWindow: null,
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("runner-volume", "volume", ">=", 1, {
        compareField: "volumeMA20",
        multiplier: 1.5,
      }),
      rule("runner-trend", "price", ">=", 1, {
        compareField: "priceMA20",
      }),
      rule("runner-change", "priceChange", ">=", 0),
    ],
  },
  {
    id: "bsjp",
    name: "BSJP",
    description: "Penyaringan momentum dan nilai transaksi menjelang penutupan.",
    timeWindow: "14:00-15:20",
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("bsjp-change", "priceChange", ">=", 0.5),
      rule("bsjp-value", "value", ">=", 1_000_000_000),
      rule("bsjp-foreign", "netForeignBuySell", ">", 0),
    ],
  },
  {
    id: "bpjs",
    name: "BPJS",
    description: "Penyaringan harga dan aktivitas transaksi intraday.",
    timeWindow: "09:15-10:30",
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("bpjs-change", "priceChange", ">=", 0.5),
      rule("bpjs-volume", "volume", ">=", 1, {
        compareField: "volumeMA20",
      }),
      rule("bpjs-frequency", "frequency", ">=", 100),
    ],
  },
  {
    id: "to-the-moon",
    name: "To The Moon",
    description: "Mencari momentum harga dan aktivitas volume yang menguat.",
    timeWindow: null,
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("moon-change", "priceChange", ">=", 2),
      rule("moon-volume", "volumeChange1d", ">=", 50),
      rule("moon-rsi", "rsi14", "<=", 75),
    ],
  },
  {
    id: "swing",
    name: "Swing",
    description: "Mencari saham dalam tren menengah dengan momentum terukur.",
    timeWindow: null,
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("swing-price-ma20", "price", ">=", 1, { compareField: "priceMA20" }),
      rule("swing-ma20-ma50", "priceMA20", ">=", 1, { compareField: "priceMA50" }),
      rule("swing-rsi-low", "rsi14", ">=", 45),
      rule("swing-rsi-high", "rsi14", "<=", 70),
    ],
  },
  {
    id: "scalping",
    name: "Scalping",
    description: "Penyaringan momentum dan likuiditas untuk pemantauan intraday.",
    timeWindow: "09:15-10:30",
    mode: "ALL",
    minMatch: null,
    rules: [
      rule("scalp-change", "priceChange", ">=", 0.3),
      rule("scalp-value", "value", ">=", 500_000_000),
      rule("scalp-volume", "volume", ">=", 1, {
        compareField: "volumeMA20",
      }),
    ],
  },
  {
    id: "bad-stock",
    name: "Saham Hindari",
    description: "Menandai kombinasi sinyal lemah untuk membantu pemeriksaan risiko.",
    timeWindow: null,
    mode: "MIN_MATCH",
    minMatch: 4,
    rules: [
      rule("bad-change", "priceChange", "<=", -2),
      rule("bad-price-ma20", "price", "<", 1, { compareField: "priceMA20" }),
      rule("bad-ma20-ma50", "priceMA20", "<", 1, { compareField: "priceMA50" }),
      rule("bad-rsi", "rsi14", "<=", 35),
      rule("bad-foreign", "netForeignBuySell", "<", 0),
      rule("bad-bandar", "bandarAccumDist", "<", 0),
    ],
  },
];

export const OPERATORS = ["<", "<=", ">", ">=", "=="];

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function compare(left, operator, right) {
  switch (operator) {
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case ">=":
      return left >= right;
    case "==":
      return left === right;
    default:
      return false;
  }
}

export function evaluateRule(stock, currentRule) {
  const actual = stock?.[currentRule.field];
  const compareValue = currentRule.compareField
    ? stock?.[currentRule.compareField]
    : currentRule.value;
  const multiplier = currentRule.compareField
    ? currentRule.multiplier
    : 1;

  if (!isNumber(actual) || !isNumber(compareValue) || !isNumber(multiplier)) {
    return {
      passed: false,
      available: false,
      actual: isNumber(actual) ? actual : null,
      expected: null,
    };
  }

  const expected = compareValue * multiplier;
  return {
    passed: compare(actual, currentRule.operator, expected),
    available: true,
    actual,
    expected,
  };
}

function ruleFieldsAvailable(rule, stocks) {
  return stocks.some((stock) => {
    const left = stock?.[rule.field];
    const right = rule.compareField ? stock?.[rule.compareField] : rule.value;
    return isNumber(left) && isNumber(right);
  });
}

function resultFor(stock, rules) {
  const evaluations = rules.map((rule) => ({
    rule,
    ...evaluateRule(stock, rule),
  }));
  return {
    stock,
    passedCount: evaluations.filter((item) => item.passed).length,
    failedRules: evaluations.filter((item) => !item.passed),
  };
}

export function runScreener(screener, stocks) {
  const enabledRules = screener.rules.filter((rule) => rule.enabled !== false);
  const rules = enabledRules.filter((rule) => ruleFieldsAvailable(rule, stocks));
  const disabledRules = enabledRules.filter((rule) => !rules.includes(rule));
  const requiredMatches = screener.mode === "MIN_MATCH" ? screener.minMatch : rules.length;
  const base = {
    activeRuleCount: rules.length,
    disabledRules,
    requiredMatches,
    blockedReason: null,
  };

  if (rules.length === 0) {
    return { ...base, matches: [], nearMisses: [], blockedReason: "no-available-rules" };
  }
  if (screener.mode === "MIN_MATCH" && requiredMatches > rules.length) {
    return {
      ...base,
      matches: [],
      nearMisses: [],
      blockedReason: "not-enough-available-rules",
    };
  }

  const scored = stocks.map((stock) => resultFor(stock, rules));
  const matches = scored
    .filter((result) => result.passedCount >= requiredMatches)
    .sort(
      (left, right) =>
        right.passedCount - left.passedCount ||
        (right.stock.value ?? 0) - (left.stock.value ?? 0),
    );
  const nearMisses = scored
    .filter((result) => result.passedCount === requiredMatches - 1)
    .sort(
      (left, right) =>
        right.passedCount - left.passedCount ||
        (right.stock.value ?? 0) - (left.stock.value ?? 0),
    );
  return { ...base, matches, nearMisses };
}
