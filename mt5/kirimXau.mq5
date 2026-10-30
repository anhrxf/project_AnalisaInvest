#property version   "1.01"
#property description "Pengirim data tick & multi-timeframe XAUUSD ke Flask server (port 5000)."

input string Sym = "XAUUSD";
input string ServerUrl = "http://127.0.0.1:5000/ingest";
input int JumlahCandle = 250;
input int IntervalDetik = 3;

ENUM_TIMEFRAMES TF_LIST[] = {
   PERIOD_M1, PERIOD_M5, PERIOD_M15, PERIOD_M30, PERIOD_H1, PERIOD_H4, PERIOD_D1
};
string TF_NAMES[] = {
   "M1", "M5", "M15", "M30", "H1", "H4", "D1"
};

int tf_rotation = 0;
bool initial_sync_done = false;

int BrokerOffsetSeconds()
{
   datetime srv = TimeTradeServer();
   datetime gmt = TimeGMT();
   if(srv <= 0 || gmt <= 0)
      return 0;
   double diff = (double)(srv - gmt);
   // Bulatkan ke kelipatan 15 menit (900 detik) terdekat agar stabil
   int rounded = (int)(MathRound(diff / 900.0) * 900);
   return rounded;
}

bool KirimTimeframe(int index)
{
   ENUM_TIMEFRAMES period = TF_LIST[index];
   string tf_name = TF_NAMES[index];

   MqlRates rates[];
   ArraySetAsSeries(rates, false); // Urutkan dari terlama ke terbaru (sesuai ekspektasi server.py)
   int copied = CopyRates(Sym, period, 0, JumlahCandle, rates);
   if(copied < 65)
      return false;

   MqlTick tick;
   if(!SymbolInfoTick(Sym, tick))
      return false;

   int digits = (int)SymbolInfoInteger(Sym, SYMBOL_DIGITS);
   int offset = BrokerOffsetSeconds();

   string json = "{";
   json += "\"offset\":" + IntegerToString(offset) + ",";
   json += "\"tf\":\"" + tf_name + "\",";
   json += StringFormat("\"tick\":{\"bid\":%s,\"ask\":%s,\"time\":%I64d},",
                        DoubleToString(tick.bid, digits),
                        DoubleToString(tick.ask, digits),
                        (long)tick.time);
   json += "\"candles\":[";

   for(int i = 0; i < copied; i++)
   {
      if(i > 0) json += ",";
      json += StringFormat("[%I64d,%s,%s,%s,%s,%I64d]",
                           (long)rates[i].time,
                           DoubleToString(rates[i].open, digits),
                           DoubleToString(rates[i].high, digits),
                           DoubleToString(rates[i].low, digits),
                           DoubleToString(rates[i].close, digits),
                           (long)rates[i].tick_volume);
   }
   json += "]}";

   char req[];
   char res[];
   string headers;
   StringToCharArray(json, req, 0, WHOLE_ARRAY, CP_UTF8);
   if(ArraySize(req) > 0)
      ArrayResize(req, ArraySize(req) - 1);

   ResetLastError();
   int status = WebRequest("POST", ServerUrl, "Content-Type: application/json\r\n", 3000, req, res, headers);
   if(status != 200)
   {
      PrintFormat("kirimXau gagal (%s): HTTP=%d, error=%d", tf_name, status, GetLastError());
      return false;
   }
   return true;
}

int OnInit()
{
   if(!SymbolSelect(Sym, true))
   {
      PrintFormat("kirimXau gagal: simbol %s tidak ditemukan.", Sym);
      return INIT_FAILED;
   }
   EventSetTimer(IntervalDetik);
   Print("kirimXau aktif. Mengirim semua timeframe awal ke ", ServerUrl);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   if(!initial_sync_done)
   {
      bool all_ok = true;
      for(int i = 0; i < ArraySize(TF_LIST); i++)
      {
         if(!KirimTimeframe(i))
            all_ok = false;
      }
      if(all_ok)
      {
         initial_sync_done = true;
         Print("kirimXau: Sinkronisasi awal semua timeframe (M1-D1) berhasil.");
      }
      return;
   }

   // Kirim timeframe prioritas (M15 & H1) setiap siklus + 1 timeframe bergilir
   KirimTimeframe(1); // M5
   KirimTimeframe(2); // M15
   KirimTimeframe(4); // H1
   KirimTimeframe(tf_rotation);
   tf_rotation = (tf_rotation + 1) % ArraySize(TF_LIST);
}