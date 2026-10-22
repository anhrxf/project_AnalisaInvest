import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SCREENERS, evaluateRule, runScreener } from "../web/screener-engine.js";

test("evaluateRule handles comparison operators and multiplier fields", () => {
  const stock = { openPrice: 101, lowPrice: 100, priceChange: 1 };
  const rule = {
    field: "openPrice",
    operator: "<=",
    compareField: "lowPrice",
    multiplier: 1.01,
  };

  assert.deepEqual(evaluateRule(stock, rule), {
    passed: true,
    available: true,
    actual: 101,
    expected: 101,
  });
  assert.equal(evaluateRule({ ...stock, openPrice: 101.1 }, rule).passed, false);
  assert.equal(evaluateRule(stock, { field: "priceChange", operator: ">", value: 0 }).passed, true);
  assert.equal(evaluateRule(stock, { field: "priceChange", operator: ">=", value: 1 }).passed, true);
  assert.equal(evaluateRule(stock, { field: "priceChange", operator: "<", value: 2 }).passed, true);
  assert.equal(evaluateRule(stock, { field: "priceChange", operator: "==", value: 1 }).passed, true);
});

test("evaluateRule treats missing indicator values as unavailable failures", () => {
  assert.deepEqual(
    evaluateRule({ price: null }, { field: "price", operator: ">", value: 0 }),
    { passed: false, available: false, actual: null, expected: null },
  );
});

test("runScreener applies MIN_MATCH, returns near misses, and ranks by value", () => {
  const screener = {
    mode: "MIN_MATCH",
    minMatch: 2,
    rules: [
      { field: "change", operator: ">", value: 0 },
      { field: "volume", operator: ">=", value: 100 },
      { field: "unavailable", operator: ">", value: 0 },
    ],
  };
  const result = runScreener(screener, [
    { symbol: "AAA", change: 1, volume: 100, value: 1000 },
    { symbol: "BBB", change: 1, volume: 200, value: 2000 },
    { symbol: "CCC", change: -1, volume: 200, value: 9000 },
  ]);

  assert.deepEqual(result.matches.map((item) => item.stock.symbol), ["BBB", "AAA"]);
  assert.deepEqual(result.nearMisses.map((item) => item.stock.symbol), ["CCC"]);
  assert.equal(result.activeRuleCount, 2);
  assert.equal(result.disabledRules.length, 1);
});

test("runScreener blocks MIN_MATCH when unavailable rules make its threshold impossible", () => {
  const result = runScreener(
    {
      mode: "MIN_MATCH",
      minMatch: 2,
      rules: [
        { field: "price", operator: ">", value: 1 },
        { field: "foreignFlow", operator: ">", value: 0 },
      ],
    },
    [{ price: 10, foreignFlow: null }],
  );

  assert.equal(result.blockedReason, "not-enough-available-rules");
  assert.equal(result.activeRuleCount, 1);
  assert.equal(result.disabledRules.length, 1);
});

test("all eight presets are present and BSJP contains no duplicate rules", () => {
  assert.equal(DEFAULT_SCREENERS.length, 8);
  const bsjp = DEFAULT_SCREENERS.find((screener) => screener.id === "bsjp");
  assert.equal(new Set(bsjp.rules.map((rule) => rule.id)).size, bsjp.rules.length);
  assert.equal(DEFAULT_SCREENERS.find((screener) => screener.id === "bad-stock").minMatch, 4);
});
