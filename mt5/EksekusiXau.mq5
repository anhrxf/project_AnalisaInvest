#property strict
#property version   "1.00"
#property description "Demo-only XAUUSD execution EA using signals from the local Flask service."

#include <Trade/Trade.mqh>

input string Sym = "XAUUSD";
input string TFSinyal = "H1";
input string URLSinyal = "http://127.0.0.1:5000/api/sinyal?tf=H1";
input ulong MagicNumber = 26102301;
input double RisikoPersen = 0.25;
input double MaksRugiHarianPersen = 1.0;
input int MaksTransaksiHarian = 3;
input int MaksRugiBeruntun = 3;
input double MaksDrawdownPersen = 5.0;
input double SLxATR = 1.5;
input double RR = 2.0;
input double SpreadMaks = 0.60;
input int Deviation = 20;
input string JamServerDihindari = "23,0";
input int PollDetik = 5;

CTrade trade;
string global_prefix;
bool previous_bot_state = false;
bool bot_state_initialized = false;

string Trimmed(string value)
{
   StringTrimLeft(value);
   StringTrimRight(value);
   return value;
}

string JsonField(string json, string key)
{
   string needle = "\"" + key + "\"";
   int position = StringFind(json, needle);
   if(position < 0)
      return "";
   position = StringFind(json, ":", position + StringLen(needle));
   if(position < 0)
      return "";
   position++;

   int length = StringLen(json);
   while(position < length)
   {
      ushort character = StringGetCharacter(json, position);
      if(character != 32 && character != 9 && character != 10 && character != 13)
         break;
      position++;
   }
   if(position >= length)
      return "";

   if(StringGetCharacter(json, position) == '"')
   {
      int end = StringFind(json, "\"", position + 1);
      if(end < 0)
         return "";
      return StringSubstr(json, position + 1, end - position - 1);
   }

   int comma = StringFind(json, ",", position);
   int brace = StringFind(json, "}", position);
   int end = comma;
   if(end < 0 || (brace >= 0 && brace < end))
      end = brace;
   if(end < 0)
      end = length;
   return Trimmed(StringSubstr(json, position, end - position));
}

bool JsonNumber(string json, string key, double &value)
{
   string field = JsonField(json, key);
   if(field == "" || field == "null")
      return false;
   value = StringToDouble(field);
   return MathIsValidNumber(value);
}

string SignalUrl()
{
   int position = StringFind(URLSinyal, "tf=");
   if(position < 0)
      return URLSinyal + (StringFind(URLSinyal, "?") < 0 ? "?" : "&") + "tf=" + TFSinyal;

   int value_start = position + 3;
   int next_parameter = StringFind(URLSinyal, "&", value_start);
   if(next_parameter < 0)
      return StringSubstr(URLSinyal, 0, value_start) + TFSinyal;
   return StringSubstr(URLSinyal, 0, value_start) + TFSinyal +
          StringSubstr(URLSinyal, next_parameter);
}

string GlobalKey(string suffix)
{
   return global_prefix + suffix;
}

bool IsSupportedTimeframe(string timeframe)
{
   return timeframe == "M1" || timeframe == "M5" || timeframe == "M15" ||
          timeframe == "M30" || timeframe == "H1" || timeframe == "H4" ||
          timeframe == "D1";
}

datetime ServerDayStart(datetime now, int &day_id)
{
   MqlDateTime parts;
   TimeToStruct(now, parts);
   day_id = parts.year * 10000 + parts.mon * 100 + parts.day;
   parts.hour = 0;
   parts.min = 0;
   parts.sec = 0;
   return StructToTime(parts);
}

bool EnsureDailyEquity(datetime now, datetime &day_start, double &start_equity)
{
   int day_id = 0;
   day_start = ServerDayStart(now, day_id);
   string day_key = GlobalKey("day");
   string equity_key = GlobalKey("dayeq");
   if(!GlobalVariableCheck(day_key) || !GlobalVariableCheck(equity_key) ||
      (int)GlobalVariableGet(day_key) != day_id)
   {
      start_equity = AccountInfoDouble(ACCOUNT_EQUITY);
      if(start_equity <= 0.0)
         return false;
      GlobalVariableSet(day_key, day_id);
      GlobalVariableSet(equity_key, start_equity);
      PrintFormat("Batas harian direset untuk %d; ekuitas awal %.2f", day_id, start_equity);
      return true;
   }

   start_equity = GlobalVariableGet(equity_key);
   return start_equity > 0.0;
}

bool CheckDrawdownLimit()
{
   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   if(equity <= 0.0)
   {
      Print("Entry ditolak: ekuitas akun tidak valid.");
      return false;
   }

   string peak_key = GlobalKey("peak");
   double peak = GlobalVariableCheck(peak_key) ? GlobalVariableGet(peak_key) : equity;
   if(peak <= 0.0 || equity > peak)
   {
      peak = equity;
      GlobalVariableSet(peak_key, peak);
   }

   double drawdown = (peak - equity) / peak * 100.0;
   if(drawdown >= MaksDrawdownPersen)
   {
      PrintFormat("EA dihentikan: drawdown %.2f%% mencapai batas %.2f%%.",
                  drawdown, MaksDrawdownPersen);
      ExpertRemove();
      return false;
   }
   return true;
}

bool HasMatchingExposure()
{
   for(int index = PositionsTotal() - 1; index >= 0; index--)
   {
      ulong ticket = PositionGetTicket(index);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) == Sym &&
         (ulong)PositionGetInteger(POSITION_MAGIC) == MagicNumber)
      {
         PrintFormat("Entry ditolak: posisi %I64u dengan simbol dan magic yang sama sudah aktif.", ticket);
         return true;
      }
   }

   for(int index = OrdersTotal() - 1; index >= 0; index--)
   {
      ulong ticket = OrderGetTicket(index);
      if(ticket == 0)
         continue;
      if(OrderGetString(ORDER_SYMBOL) == Sym &&
         (ulong)OrderGetInteger(ORDER_MAGIC) == MagicNumber)
      {
         PrintFormat("Entry ditolak: order pending %I64u dengan simbol dan magic yang sama sudah aktif.", ticket);
         return true;
      }
   }
   return false;
}

int CountTodayEntries(datetime day_start, datetime now)
{
   if(!HistorySelect(day_start, now))
   {
      PrintFormat("Entry ditolak: gagal membaca history harian, error=%d.", GetLastError());
      return -1;
   }

   ulong counted_orders[];
   int count = 0;
   int deals = HistoryDealsTotal();
   for(int index = 0; index < deals; index++)
   {
      ulong deal = HistoryDealGetTicket(index);
      if(deal == 0 ||
         HistoryDealGetString(deal, DEAL_SYMBOL) != Sym ||
         (ulong)HistoryDealGetInteger(deal, DEAL_MAGIC) != MagicNumber)
         continue;

      ENUM_DEAL_ENTRY entry = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(deal, DEAL_ENTRY);
      if(entry != DEAL_ENTRY_IN && entry != DEAL_ENTRY_INOUT)
         continue;

      ulong order = (ulong)HistoryDealGetInteger(deal, DEAL_ORDER);
      bool already_counted = false;
      for(int seen = 0; seen < ArraySize(counted_orders); seen++)
      {
         if(counted_orders[seen] == order)
         {
            already_counted = true;
            break;
         }
      }
      if(!already_counted)
      {
         int size = ArraySize(counted_orders);
         if(ArrayResize(counted_orders, size + 1) != size + 1)
         {
            Print("Entry ditolak: gagal mengalokasikan memori untuk pemeriksaan transaksi harian.");
            return -1;
         }
         counted_orders[size] = order;
         count++;
      }
   }
   return count;
}

int CountConsecutiveLosses(datetime now)
{
   if(!HistorySelect(0, now))
   {
      PrintFormat("Entry ditolak: gagal membaca riwayat kerugian, error=%d.", GetLastError());
      return -1;
   }

   int losses = 0;
   for(int index = HistoryDealsTotal() - 1; index >= 0; index--)
   {
      ulong deal = HistoryDealGetTicket(index);
      if(deal == 0 ||
         HistoryDealGetString(deal, DEAL_SYMBOL) != Sym ||
         (ulong)HistoryDealGetInteger(deal, DEAL_MAGIC) != MagicNumber)
         continue;

      ENUM_DEAL_ENTRY entry = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(deal, DEAL_ENTRY);
      if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_OUT_BY &&
         entry != DEAL_ENTRY_INOUT)
         continue;

      double net = HistoryDealGetDouble(deal, DEAL_PROFIT) +
                   HistoryDealGetDouble(deal, DEAL_COMMISSION) +
                   HistoryDealGetDouble(deal, DEAL_SWAP) +
                   HistoryDealGetDouble(deal, DEAL_FEE);
      if(net < 0.0)
         losses++;
      else if(net > 0.0)
         break;
   }
   return losses;
}

bool IsAvoidedHour(datetime now)
{
   MqlDateTime parts;
   TimeToStruct(now, parts);
   string hours[];
   ushort separator = StringGetCharacter(",", 0);
   int count = StringSplit(JamServerDihindari, separator, hours);
   for(int index = 0; index < count; index++)
   {
      string hour_text = Trimmed(hours[index]);
      if(hour_text == "")
         continue;
      int hour = (int)StringToInteger(hour_text);
      if(hour >= 0 && hour <= 23 && hour == parts.hour)
         return true;
   }
   return false;
}

bool GetSignal(string &signal, double &atr, double &signal_spread, datetime &candle_time)
{
   char request[];
   char response[];
   string response_headers;
   ResetLastError();
   int status = WebRequest("GET", SignalUrl(), "", 3000, request, response, response_headers);
   if(status != 200)
   {
      PrintFormat("Entry ditolak: WebRequest sinyal gagal, HTTP=%d, error=%d.", status, GetLastError());
      return false;
   }

   string json = CharArrayToString(response, 0, -1, CP_UTF8);
   string stale = JsonField(json, "data_basi");
   if(stale == "true")
   {
      Print("Entry ditolak: data Flask ditandai basi.");
      return false;
   }
   if(stale != "false")
   {
      Print("Entry ditolak: field data_basi tidak valid atau tidak tersedia.");
      return false;
   }

   signal = JsonField(json, "sinyal_baru");
   if(signal == "" || signal == "null")
   {
      Print("Tidak ada entry: sinyal_baru bernilai null.");
      return false;
   }
   StringToUpper(signal);
   if(signal != "BUY" && signal != "SELL")
   {
      PrintFormat("Entry ditolak: nilai sinyal tidak dikenal (%s).", signal);
      return false;
   }

   double candle_value = 0.0;
   if(!JsonNumber(json, "atr", atr) || atr <= 0.0 ||
      !JsonNumber(json, "spread", signal_spread) || signal_spread < 0.0 ||
      !JsonNumber(json, "waktu_candle_tertutup", candle_value) ||
      candle_value <= 0.0)
   {
      Print("Entry ditolak: field atr, spread, atau waktu candle tidak valid.");
      return false;
   }
   candle_time = (datetime)candle_value;
   return true;
}

bool ReadBotEnabled()
{
   char request[];
   char response[];
   string response_headers;
   ResetLastError();
   int status = WebRequest("GET", "http://127.0.0.1:5000/api/bot",
                           "", 3000, request, response, response_headers);
   if(status != 200)
   {
      PrintFormat("Bot nonaktif sementara: gagal membaca kontrol Flask, HTTP=%d, error=%d.",
                  status, GetLastError());
      return false;
   }

   string json = CharArrayToString(response, 0, -1, CP_UTF8);
   string enabled = JsonField(json, "enabled");
   if(enabled != "true" && enabled != "false")
   {
      Print("Bot nonaktif sementara: respons kontrol Flask tidak valid.");
      return false;
   }
   return enabled == "true";
}

bool PublishPortfolio(bool bot_enabled)
{
   string positions = "[";
   bool first = true;
   for(int index = PositionsTotal() - 1; index >= 0; index--)
   {
      ulong ticket = PositionGetTicket(index);
      if(ticket == 0)
         continue;
      string side = (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY
         ? "BUY" : "SELL";
      if(!first)
         positions += ",";
      first = false;
      positions += "{\"symbol\":\"" + PositionGetString(POSITION_SYMBOL) + "\"";
      positions += ",\"side\":\"" + side + "\"";
      positions += ",\"volume\":" + DoubleToString(PositionGetDouble(POSITION_VOLUME), 8);
      positions += ",\"open_price\":" + DoubleToString(PositionGetDouble(POSITION_PRICE_OPEN), 8);
      positions += ",\"current_price\":" + DoubleToString(PositionGetDouble(POSITION_PRICE_CURRENT), 8);
      positions += ",\"sl\":" + DoubleToString(PositionGetDouble(POSITION_SL), 8);
      positions += ",\"tp\":" + DoubleToString(PositionGetDouble(POSITION_TP), 8);
      positions += ",\"profit\":" + DoubleToString(PositionGetDouble(POSITION_PROFIT), 2) + "}";
   }
   positions += "]";

   string json = "{\"is_demo\":true";
   json += ",\"bot_enabled\":" + (bot_enabled ? "true" : "false");
   json += ",\"balance\":" + DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2);
   json += ",\"equity\":" + DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2);
   json += ",\"margin\":" + DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN), 2);
   json += ",\"free_margin\":" + DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2);
   json += ",\"currency\":\"" + AccountInfoString(ACCOUNT_CURRENCY) + "\"";
   json += ",\"positions\":" + positions + "}";

   char request[];
   char response[];
   string response_headers;
   StringToCharArray(json, request, 0, WHOLE_ARRAY, CP_UTF8);
   if(ArraySize(request) > 0)
      ArrayResize(request, ArraySize(request) - 1);
   ResetLastError();
   int status = WebRequest("POST", "http://127.0.0.1:5000/ingest/portfolio",
                           "Content-Type: application/json\r\n", 3000,
                           request, response, response_headers);
   if(status != 200)
   {
      PrintFormat("Portofolio demo gagal dikirim, HTTP=%d, error=%d.",
                  status, GetLastError());
      return false;
   }
   return true;
}

double FloorVolume(double volume, double step, int digits)
{
   if(step <= 0.0)
      return 0.0;
   double floored = MathFloor(volume / step + 1e-10) * step;
   return NormalizeDouble(floored, digits);
}

int VolumeDigits(double step)
{
   for(int digits = 0; digits <= 8; digits++)
   {
      if(MathAbs(NormalizeDouble(step, digits) - step) < 1e-9)
         return digits;
   }
   return 8;
}

ulong FindMatchingPosition()
{
   for(int index = PositionsTotal() - 1; index >= 0; index--)
   {
      ulong ticket = PositionGetTicket(index);
      if(ticket != 0 && PositionGetString(POSITION_SYMBOL) == Sym &&
         (ulong)PositionGetInteger(POSITION_MAGIC) == MagicNumber)
         return ticket;
   }
   return 0;
}

void Reject(string reason)
{
   Print("Entry ditolak: ", reason);
}

void ProcessSignal()
{
   datetime now = TimeTradeServer();
   if(now <= 0)
   {
      Reject("waktu server broker tidak tersedia.");
      return;
   }
   datetime day_start = 0;
   double day_equity = 0.0;
   if(!EnsureDailyEquity(now, day_start, day_equity))
   {
      Reject("ekuitas awal hari tidak tersedia.");
      return;
   }
   if(!CheckDrawdownLimit())
      return;

   string signal;
   double atr = 0.0;
   double signal_spread = 0.0;
   datetime candle_time = 0;
   if(!GetSignal(signal, atr, signal_spread, candle_time))
      return;

   string candle_key = GlobalKey("candle");
   double previous_candle = GlobalVariableCheck(candle_key)
      ? GlobalVariableGet(candle_key)
      : 0.0;
   if((double)candle_time <= previous_candle)
   {
      PrintFormat("Tidak ada entry: candle %s sudah diproses.", TimeToString(candle_time));
      return;
   }
   GlobalVariableSet(candle_key, (double)candle_time);
   PrintFormat("Memproses sinyal %s untuk candle tertutup %s.",
               signal, TimeToString(candle_time));

   if(HasMatchingExposure())
      return;

   if(IsAvoidedHour(now))
   {
      MqlDateTime parts;
      TimeToStruct(now, parts);
      Reject(StringFormat("jam server %02d dihindari.", parts.hour));
      return;
   }

   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double daily_loss_limit = day_equity * MaksRugiHarianPersen / 100.0;
   double daily_change = equity - day_equity;
   if(daily_change <= -daily_loss_limit)
   {
      Reject(StringFormat("rugi harian %.2f mencapai batas %.2f.",
                          -daily_change, daily_loss_limit));
      return;
   }

   int transactions_today = CountTodayEntries(day_start, now);
   if(transactions_today < 0)
      return;
   if(transactions_today >= MaksTransaksiHarian)
   {
      Reject(StringFormat("jumlah transaksi hari ini %d mencapai batas %d.",
                          transactions_today, MaksTransaksiHarian));
      return;
   }

   int consecutive_losses = CountConsecutiveLosses(now);
   if(consecutive_losses < 0)
      return;
   if(consecutive_losses >= MaksRugiBeruntun)
   {
      Reject(StringFormat("rugi beruntun %d mencapai batas %d.",
                          consecutive_losses, MaksRugiBeruntun));
      return;
   }

   MqlTick tick;
   if(!SymbolInfoTick(Sym, tick) || tick.ask <= 0.0 || tick.bid <= 0.0)
   {
      Reject("quote broker tidak tersedia.");
      return;
   }
   double actual_spread = tick.ask - tick.bid;
   double spread = MathMax(actual_spread, signal_spread);
   if(spread > SpreadMaks)
   {
      Reject(StringFormat("spread %.5f melebihi batas %.5f.", spread, SpreadMaks));
      return;
   }
   if(spread > 0.05 * atr)
   {
      Reject(StringFormat("spread %.5f melebihi 5%% ATR %.5f.", spread, 0.05 * atr));
      return;
   }

   double point = SymbolInfoDouble(Sym, SYMBOL_POINT);
   double tick_size = SymbolInfoDouble(Sym, SYMBOL_TRADE_TICK_SIZE);
   double tick_value = SymbolInfoDouble(Sym, SYMBOL_TRADE_TICK_VALUE);
   double volume_min = SymbolInfoDouble(Sym, SYMBOL_VOLUME_MIN);
   double volume_max = SymbolInfoDouble(Sym, SYMBOL_VOLUME_MAX);
   double volume_step = SymbolInfoDouble(Sym, SYMBOL_VOLUME_STEP);
   int digits = (int)SymbolInfoInteger(Sym, SYMBOL_DIGITS);
   if(point <= 0.0 || tick_size <= 0.0 || tick_value <= 0.0 ||
      volume_min <= 0.0 || volume_max < volume_min || volume_step <= 0.0)
   {
      Reject("spesifikasi tick, volume, atau point dari broker tidak valid.");
      return;
   }

   double entry = signal == "BUY" ? tick.ask : tick.bid;
   double stop_distance = SLxATR * atr;
   double target_distance = RR * stop_distance;
   double stop_loss = signal == "BUY"
      ? NormalizeDouble(entry - stop_distance, digits)
      : NormalizeDouble(entry + stop_distance, digits);
   double take_profit = signal == "BUY"
      ? NormalizeDouble(entry + target_distance, digits)
      : NormalizeDouble(entry - target_distance, digits);
   double stop_level = (double)SymbolInfoInteger(Sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
   double freeze_level = (double)SymbolInfoInteger(Sym, SYMBOL_TRADE_FREEZE_LEVEL) * point;
   double sl_distance = MathAbs(entry - stop_loss);
   double tp_distance = MathAbs(entry - take_profit);
   if(sl_distance < stop_level || tp_distance < stop_level ||
      sl_distance <= freeze_level || tp_distance <= freeze_level)
   {
      Reject(StringFormat("jarak SL/TP tidak memenuhi stops/freeze broker (SL %.5f, TP %.5f, stop %.5f, freeze %.5f).",
                          sl_distance, tp_distance, stop_level, freeze_level));
      return;
   }

   double risk_amount = equity * RisikoPersen / 100.0;
   double loss_per_lot = (sl_distance / tick_size) * tick_value;
   if(risk_amount <= 0.0 || loss_per_lot <= 0.0)
   {
      Reject("nilai risiko atau potensi rugi per lot tidak valid.");
      return;
   }
   double raw_volume = risk_amount / loss_per_lot;
   double volume = FloorVolume(MathMin(raw_volume, volume_max),
                               volume_step, VolumeDigits(volume_step));
   if(volume < volume_min)
   {
      Reject(StringFormat("lot hasil %.8f lebih kecil dari minimum broker %.8f; tidak dibulatkan naik.",
                          volume, volume_min));
      return;
   }

   ENUM_ORDER_TYPE order_type = signal == "BUY" ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double required_margin = 0.0;
   if(!OrderCalcMargin(order_type, Sym, volume, entry, required_margin))
   {
      Reject(StringFormat("OrderCalcMargin gagal, error=%d.", GetLastError()));
      return;
   }
   double free_margin = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   if(required_margin <= 0.0 || required_margin > free_margin)
   {
      Reject(StringFormat("free margin tidak cukup (butuh %.2f, tersedia %.2f).",
                          required_margin, free_margin));
      return;
   }

   trade.SetExpertMagicNumber(MagicNumber);
   trade.SetDeviationInPoints((ulong)Deviation);
   if(!trade.SetTypeFillingBySymbol(Sym))
   {
      Reject("mode filling broker untuk simbol tidak dapat ditentukan.");
      return;
   }

   bool sent = signal == "BUY"
      ? trade.Buy(volume, Sym, entry, stop_loss, take_profit, "EksekusiXau")
      : trade.Sell(volume, Sym, entry, stop_loss, take_profit, "EksekusiXau");
   uint retcode = trade.ResultRetcode();
   PrintFormat("Order %s dikirim: volume=%.8f entry=%.5f SL=%.5f TP=%.5f retcode=%u (%s).",
               signal, volume, entry, stop_loss, take_profit,
               retcode, trade.ResultRetcodeDescription());
   if(!sent || (retcode != TRADE_RETCODE_DONE &&
                retcode != TRADE_RETCODE_DONE_PARTIAL &&
                retcode != TRADE_RETCODE_PLACED))
   {
      Reject(StringFormat("broker tidak menerima order, retcode=%u (%s).",
                          retcode, trade.ResultRetcodeDescription()));
      return;
   }

   if(retcode == TRADE_RETCODE_PLACED)
      Print("Order masih berstatus placed; verifikasi SL/TP dilakukan saat posisi terisi.");
}

int OnInit()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
   {
      Print("EA hanya untuk akun demo");
      return INIT_FAILED;
   }

   if(!IsSupportedTimeframe(TFSinyal) || PollDetik < 1 ||
      RisikoPersen <= 0.0 || MaksRugiHarianPersen <= 0.0 ||
      MaksTransaksiHarian < 1 || MaksRugiBeruntun < 1 ||
      MaksDrawdownPersen <= 0.0 || SLxATR <= 0.0 || RR <= 0.0 ||
      SpreadMaks <= 0.0 || Deviation < 0 || Sym == "" || URLSinyal == "")
   {
      Print("EA gagal dimulai: konfigurasi input tidak valid.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(!SymbolSelect(Sym, true))
   {
      PrintFormat("EA gagal dimulai: simbol %s tidak tersedia.", Sym);
      return INIT_FAILED;
   }

   global_prefix = StringFormat("EXAU_%I64d_%s_%I64u_",
                                AccountInfoInteger(ACCOUNT_LOGIN), Sym, MagicNumber);
   if(StringLen(GlobalKey("candle")) > 63)
   {
      Print("EA gagal dimulai: nama variabel global melebihi batas MT5.");
      return INIT_PARAMETERS_INCORRECT;
   }
   trade.SetExpertMagicNumber(MagicNumber);
   trade.SetDeviationInPoints((ulong)Deviation);
   if(!EventSetTimer(PollDetik))
   {
      PrintFormat("EA gagal dimulai: EventSetTimer gagal, error=%d.", GetLastError());
      return INIT_FAILED;
   }

   PrintFormat("EksekusiXau aktif khusus akun demo. Simbol=%s, timeframe=%s, polling=%d detik.",
               Sym, TFSinyal, PollDetik);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
   {
      Print("EA dihentikan: akun bukan akun demo.");
      ExpertRemove();
      return;
   }
   bool bot_enabled = ReadBotEnabled();
   PublishPortfolio(bot_enabled);
   if(!bot_state_initialized || bot_enabled != previous_bot_state)
   {
      Print(bot_enabled ? "Bot auto-trade demo diaktifkan dari XAU Terminal."
                        : "Bot auto-trade demo nonaktif; tidak membuka posisi baru.");
      previous_bot_state = bot_enabled;
      bot_state_initialized = true;
   }
   if(!bot_enabled)
      return;
   ProcessSignal();
}

void OnTradeTransaction(const MqlTradeTransaction &transaction,
                        const MqlTradeRequest &request,
                        const MqlTradeResult &result)
{
   if(transaction.type != TRADE_TRANSACTION_DEAL_ADD || transaction.deal == 0 ||
      !HistoryDealSelect(transaction.deal))
      return;
   if(HistoryDealGetString(transaction.deal, DEAL_SYMBOL) != Sym ||
      (ulong)HistoryDealGetInteger(transaction.deal, DEAL_MAGIC) != MagicNumber)
      return;

   ENUM_DEAL_ENTRY entry = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(transaction.deal, DEAL_ENTRY);
   if(entry != DEAL_ENTRY_IN && entry != DEAL_ENTRY_INOUT)
      return;

   ulong ticket = FindMatchingPosition();
   if(ticket == 0)
   {
      Print("Peringatan: deal terisi tetapi posisi EA tidak ditemukan untuk verifikasi SL/TP.");
      return;
   }
   double stop_loss = PositionGetDouble(POSITION_SL);
   double take_profit = PositionGetDouble(POSITION_TP);
   if(stop_loss > 0.0 && take_profit > 0.0)
      return;

   PrintFormat("PERINGATAN: posisi %I64u terisi tanpa SL/TP; menutup posisi segera.", ticket);
   if(!trade.PositionClose(ticket, (ulong)Deviation))
   {
      PrintFormat("BAHAYA: penutupan posisi tanpa SL/TP gagal. Retcode=%u, %s",
                  trade.ResultRetcode(), trade.ResultRetcodeDescription());
      return;
   }
   PrintFormat("Posisi tanpa perlindungan %I64u ditutup. Retcode=%u, %s",
               ticket, trade.ResultRetcode(), trade.ResultRetcodeDescription());
}
