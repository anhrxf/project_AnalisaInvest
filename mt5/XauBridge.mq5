#property strict
#property version   "1.00"
#property description "Read-only XAUUSD market-data bridge for the local AnalisaInvest web app."

input string InpServerUrl = "http://127.0.0.1:8000";
input int InpUpdateSeconds = 5;
input int InpBars = 500;

string Trimmed(string value)
{
   StringTrimLeft(value);
   StringTrimRight(value);
   return value;
}

string JsonStringValue(string json, string key, string fallback)
{
   string needle = "\"" + key + "\":\"";
   int start = StringFind(json, needle);
   if(start < 0)
      return fallback;
   start += StringLen(needle);
   int end = StringFind(json, "\"", start);
   if(end < 0)
      return fallback;
   return StringSubstr(json, start, end - start);
}

bool HttpGet(string url, string &body)
{
   char request[];
   char result[];
   string result_headers;
   ResetLastError();
   int status = WebRequest("GET", url, "", 5000, request, result, result_headers);
   if(status != 200)
   {
      PrintFormat("XAU Bridge GET gagal, HTTP=%d, error=%d, URL=%s",
                  status, GetLastError(), url);
      return false;
   }
   body = CharArrayToString(result, 0, -1, CP_UTF8);
   return true;
}

bool HttpPost(string url, string json)
{
   char request[];
   char result[];
   string result_headers;
   StringToCharArray(json, request, 0, WHOLE_ARRAY, CP_UTF8);
   if(ArraySize(request) > 0)
      ArrayResize(request, ArraySize(request) - 1);
   ResetLastError();
   int status = WebRequest("POST", url, "Content-Type: application/json\r\n",
                           5000, request, result, result_headers);
   if(status != 200)
   {
      string response_body = CharArrayToString(result, 0, -1, CP_UTF8);
      PrintFormat("XAU Bridge POST gagal, HTTP=%d, error=%d, response=%s",
                  status, GetLastError(), response_body);
      return false;
   }
   return true;
}

ENUM_TIMEFRAMES ParseTimeframe(string value)
{
   if(value == "M1") return PERIOD_M1;
   if(value == "M5") return PERIOD_M5;
   if(value == "M15") return PERIOD_M15;
   if(value == "M30") return PERIOD_M30;
   if(value == "H1") return PERIOD_H1;
   if(value == "H4") return PERIOD_H4;
   if(value == "D1") return PERIOD_D1;
   return PERIOD_H1;
}

double ReadIndicator(int handle, int buffer)
{
   if(handle == INVALID_HANDLE)
      return EMPTY_VALUE;
   double values[1];
   if(CopyBuffer(handle, buffer, 0, 1, values) != 1)
      return EMPTY_VALUE;
   return values[0];
}

string NumberOrNull(double value, int digits)
{
   if(value == EMPTY_VALUE || !MathIsValidNumber(value))
      return "null";
   return DoubleToString(value, digits);
}

void PublishMarketData()
{
   string config_body;
   string config_url = InpServerUrl + "/mt5/config";
   if(!HttpGet(config_url, config_body))
      return;

   string symbol = JsonStringValue(config_body, "symbol", _Symbol);
   string timeframe_name = JsonStringValue(config_body, "timeframe", "H1");
   if(symbol != _Symbol)
   {
      PrintFormat("Simbol chart %s berbeda dari MT5_SYMBOL %s. Buka chart yang sesuai.",
                  _Symbol, symbol);
      return;
   }

   ENUM_TIMEFRAMES timeframe = ParseTimeframe(timeframe_name);
   int requested_bars = (int)MathMax(100, MathMin(InpBars, 1000));
   MqlRates rates[];
   ArraySetAsSeries(rates, false);
   int copied = CopyRates(symbol, timeframe, 0, requested_bars, rates);
   if(copied <= 0)
   {
      PrintFormat("Histori %s %s tidak tersedia, error=%d",
                  symbol, timeframe_name, GetLastError());
      return;
   }

   int sma20_handle = iMA(symbol, timeframe, 20, 0, MODE_SMA, PRICE_CLOSE);
   int sma50_handle = iMA(symbol, timeframe, 50, 0, MODE_SMA, PRICE_CLOSE);
   int rsi_handle = iRSI(symbol, timeframe, 14, PRICE_CLOSE);
   int atr_handle = iATR(symbol, timeframe, 14);
   int macd_handle = iMACD(symbol, timeframe, 12, 26, 9, PRICE_CLOSE);

   double sma20 = ReadIndicator(sma20_handle, 0);
   double sma50 = ReadIndicator(sma50_handle, 0);
   double rsi14 = ReadIndicator(rsi_handle, 0);
   double atr14 = ReadIndicator(atr_handle, 0);
   double macd = ReadIndicator(macd_handle, 0);
   double macd_signal = ReadIndicator(macd_handle, 1);

   MqlTick tick;
   bool has_tick = SymbolInfoTick(symbol, tick);
   int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(symbol, SYMBOL_POINT);
   double contract_size = SymbolInfoDouble(symbol, SYMBOL_TRADE_CONTRACT_SIZE);
   string currency = SymbolInfoString(symbol, SYMBOL_CURRENCY_PROFIT);

   string candles = "[";
   for(int index = 0; index < copied; index++)
   {
      if(index > 0)
         candles += ",";
      candles += "{\"time\":" + (string)((long)rates[index].time * 1000);
      candles += ",\"open\":" + DoubleToString(rates[index].open, digits);
      candles += ",\"high\":" + DoubleToString(rates[index].high, digits);
      candles += ",\"low\":" + DoubleToString(rates[index].low, digits);
      candles += ",\"close\":" + DoubleToString(rates[index].close, digits);
      candles += ",\"volume\":" + (string)rates[index].tick_volume + "}";
   }
   candles += "]";

   string bullish = sma20 != EMPTY_VALUE && sma50 != EMPTY_VALUE &&
                    rates[copied - 1].close > sma20 && sma20 > sma50 ? "true" : "false";
   string bearish = sma20 != EMPTY_VALUE && sma50 != EMPTY_VALUE &&
                    rates[copied - 1].close < sma20 && sma20 < sma50 ? "true" : "false";
   string signal = bullish == "true" ? "bullish" : bearish == "true" ? "bearish" : "neutral";

   string json = "{\"symbol\":\"" + symbol + "\",\"timeframe\":\"" + timeframe_name + "\"";
   json += ",\"terminal\":\"MetaTrader 5\",\"company\":\"" +
           AccountInfoString(ACCOUNT_COMPANY) + "\"";
   json += ",\"digits\":" + (string)digits;
   json += ",\"point\":" + NumberOrNull(point, digits + 1);
   json += ",\"contract_size\":" + NumberOrNull(contract_size, 2);
   json += ",\"currency\":\"" + currency + "\"";
   json += ",\"tick\":{\"bid\":" + (has_tick ? NumberOrNull(tick.bid, digits) : "null");
   json += ",\"ask\":" + (has_tick ? NumberOrNull(tick.ask, digits) : "null");
   json += ",\"time\":" + (has_tick ? (string)((long)tick.time * 1000) : "null") + "}";
   json += ",\"candle\":{\"time\":" + (string)((long)rates[copied - 1].time * 1000);
   json += ",\"open\":" + DoubleToString(rates[copied - 1].open, digits);
   json += ",\"high\":" + DoubleToString(rates[copied - 1].high, digits);
   json += ",\"low\":" + DoubleToString(rates[copied - 1].low, digits);
   json += ",\"close\":" + DoubleToString(rates[copied - 1].close, digits);
   json += ",\"volume\":" + (string)rates[copied - 1].tick_volume + "}";
   json += ",\"indicators\":{\"sma20\":" + NumberOrNull(sma20, digits);
   json += ",\"sma50\":" + NumberOrNull(sma50, digits);
   json += ",\"rsi14\":" + NumberOrNull(rsi14, 2);
   json += ",\"atr14\":" + NumberOrNull(atr14, digits);
   json += ",\"macd\":" + NumberOrNull(macd, digits);
   json += ",\"macd_signal\":" + NumberOrNull(macd_signal, digits);
   json += ",\"history_count\":" + (string)copied + "}";
   json += ",\"signal\":\"" + signal + "\",\"candles\":" + candles + "}";

   HttpPost(InpServerUrl + "/mt5/data", json);

   if(sma20_handle != INVALID_HANDLE) IndicatorRelease(sma20_handle);
   if(sma50_handle != INVALID_HANDLE) IndicatorRelease(sma50_handle);
   if(rsi_handle != INVALID_HANDLE) IndicatorRelease(rsi_handle);
   if(atr_handle != INVALID_HANDLE) IndicatorRelease(atr_handle);
   if(macd_handle != INVALID_HANDLE) IndicatorRelease(macd_handle);
}

int OnInit()
{
   EventSetTimer((int)MathMax(2, InpUpdateSeconds));
   PublishMarketData();
   Print("XAU Bridge aktif. Izinkan http://127.0.0.1:8000 pada Tools > Options > Expert Advisors > WebRequest.");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   PublishMarketData();
}
