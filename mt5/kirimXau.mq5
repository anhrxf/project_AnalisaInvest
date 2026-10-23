input string Sym = "XAUUSD";
input int JumlahBar = 500;
input string URL = "http://127.0.0.1:5000/ingest";

ENUM_TIMEFRAMES TFS[7] = {PERIOD_M1, PERIOD_M5, PERIOD_M15, PERIOD_M30, PERIOD_H1, PERIOD_H4, PERIOD_D1};
string NAMA[7] = {"M1", "M5", "M15", "M30", "H1", "H4", "D1"};
int idx = 0;

int OnInit()
{
   SymbolSelect(Sym, true);
   EventSetTimer(1);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason) { EventKillTimer(); }

void Kirim(string json)
{
   char data[], res[];
   string hdr;
   StringToCharArray(json, data, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(data, ArraySize(data) - 1);
   int code = WebRequest("POST", URL, "Content-Type: application/json\r\n", 2000, data, res, hdr);
   if(code == -1) Print("WebRequest gagal: ", GetLastError());
}

void OnTimer()
{
   MqlTick t;
   if(!SymbolInfoTick(Sym, t)) return;
   int dg = (int)SymbolInfoInteger(Sym, SYMBOL_DIGITS);

   // selisih waktu server broker terhadap UTC, dibulatkan ke 15 menit
   long off = (long)MathRound((double)(TimeTradeServer() - TimeGMT()) / 900.0) * 900;

   string json = "{\"offset\":" + (string)off +
                 ",\"tick\":{\"time\":" + (string)(long)t.time +
                 ",\"bid\":" + DoubleToString(t.bid, dg) +
                 ",\"ask\":" + DoubleToString(t.ask, dg) + "}";

   // satu timeframe per detik, bergiliran
   MqlRates r[];
   int n = CopyRates(Sym, TFS[idx], 0, JumlahBar, r);
   if(n > 0)
   {
      json += ",\"tf\":\"" + NAMA[idx] + "\",\"candles\":[";
      for(int i = 0; i < n; i++)
      {
         if(i > 0) json += ",";
         json += "[" + (string)(long)r[i].time + "," +
                 DoubleToString(r[i].open, dg) + "," + DoubleToString(r[i].high, dg) + "," +
                 DoubleToString(r[i].low, dg) + "," + DoubleToString(r[i].close, dg) + "," +
                 (string)r[i].tick_volume + "]";
      }
      json += "]";
   }
   json += "}";
   Kirim(json);
   idx = (idx + 1) % 7;
}