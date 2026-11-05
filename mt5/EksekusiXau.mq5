#property strict
#property version   "1.00"
#property description "Demo-only XAUUSD execution EA using signals from the local Flask service."

#include <Trade/Trade.mqh>

enum ENUM_MODE
{
   MODE_SCALPING,
   MODE_DAYTRADE,
   MODE_SWING,
   MODE_NEKAT
};

input ENUM_MODE ModeTrading = MODE_DAYTRADE;
input string Sym = "XAUUSD";
input ulong MagicNumber = 26102301;
input double RisikoPersen = 0.25;
input double MaksRugiHarianPersen = 1.0;
input int MaksRugiBeruntun = 3;
input double MaksDrawdownPersen = 5.0;
input int Deviation = 20;
input int PollDetik = 5;
input bool GunakanFilterJam = false;
input bool AbaikanBatasRugiBeruntun = false;

CTrade trade;
string global_prefix;
bool previous_bot_state = false;
bool bot_state_initialized = false;
string active_mode = "daytrade";
int active_mode_id = MODE_DAYTRADE;
string signal_timeframe = "";
int signal_timeframe_seconds = 0;
int minimum_score = 0;
double sl_atr = 0.0;
double risk_reward = 0.0;
double breakeven_r = 0.0;
double trailing_start_r = 0.0;
double trailing_atr = 0.0;
int max_transactions_daily = 0;
double max_spread_atr_percent = 0.0;
int trading_hour_start = 0;
int trading_hour_end = 0;
int max_hold_candles = 0;
int close_all_hour = 0;
int close_friday_hour = 0;
double effective_risk_percent = 0.0;
double effective_daily_loss_percent = 0.0;
double effective_drawdown_percent = 0.0;
int effective_consecutive_losses = 0;
double pending_atr = 0.0;
double pending_breakeven_r = 0.0;
double pending_trailing_start_r = 0.0;
double pending_trailing_atr = 0.0;
int pending_mode_id = 0;
int pending_max_hold_candles = 0;
int pending_timeframe_seconds = 0;
double pending_entry_spread = 0.0;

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

double AmbilAngka(string json, string key)
{
   double value = 0.0;
   if(!JsonNumber(json, key, value))
      return EMPTY_VALUE;
   return value;
}

string ModeName(ENUM_MODE mode)
{
   if(mode == MODE_SCALPING) return "scalping";
   if(mode == MODE_DAYTRADE) return "daytrade";
   if(mode == MODE_SWING) return "swing";
   if(mode == MODE_NEKAT) return "nekat";
   return "";
}

int ModeId(string mode)
{
   if(mode == "scalping") return MODE_SCALPING;
   if(mode == "daytrade") return MODE_DAYTRADE;
   if(mode == "swing") return MODE_SWING;
   if(mode == "nekat") return MODE_NEKAT;
   return -1;
}

ENUM_TIMEFRAMES TimeframeValue(string timeframe)
{
   if(timeframe == "M1") return PERIOD_M1;
   if(timeframe == "M5") return PERIOD_M5;
   if(timeframe == "M15") return PERIOD_M15;
   if(timeframe == "M30") return PERIOD_M30;
   if(timeframe == "H1") return PERIOD_H1;
   if(timeframe == "H4") return PERIOD_H4;
   if(timeframe == "D1") return PERIOD_D1;
   return PERIOD_CURRENT;
}

ENUM_TIMEFRAMES TimeframeBySeconds(int seconds)
{
   if(seconds == 60) return PERIOD_M1;
   if(seconds == 300) return PERIOD_M5;
   if(seconds == 900) return PERIOD_M15;
   if(seconds == 1800) return PERIOD_M30;
   if(seconds == 3600) return PERIOD_H1;
   if(seconds == 14400) return PERIOD_H4;
   if(seconds == 86400) return PERIOD_D1;
   return PERIOD_CURRENT;
}

string PresetUrl()
{
   return "http://127.0.0.1:5000/api/preset?mode=" + active_mode;
}

string SignalUrl()
{
   return "http://127.0.0.1:5000/api/sinyal?mode=" + active_mode;
}

bool ReadPresetValue(string json, string key, double &value)
{
   value = AmbilAngka(json, key);
   if(value == EMPTY_VALUE)
   {
      PrintFormat("EA gagal dimulai: field preset '%s' hilang atau bukan angka.", key);
      return false;
   }
   return true;
}

bool LoadPreset()
{
   char request[];
   char response[];
   string response_headers;
   ResetLastError();
   int status = WebRequest("GET", PresetUrl(), "", 5000,
                           request, response, response_headers);
   if(status != 200)
   {
      PrintFormat("EA gagal dimulai: preset Flask tidak terjangkau, HTTP=%d, error=%d.",
                  status, GetLastError());
      return false;
   }

   string json = CharArrayToString(response, 0, -1, CP_UTF8);
   if(JsonField(json, "mode") != active_mode)
   {
      Print("EA gagal dimulai: mode pada respons preset tidak sesuai.");
      return false;
   }
   signal_timeframe = JsonField(json, "tf");
   ENUM_TIMEFRAMES period = TimeframeValue(signal_timeframe);
   if(period == PERIOD_CURRENT)
   {
      Print("EA gagal dimulai: timeframe preset tidak dikenal.");
      return false;
   }
   signal_timeframe_seconds = PeriodSeconds(period);
   if(signal_timeframe_seconds <= 0)
   {
      Print("EA gagal dimulai: durasi timeframe preset tidak valid.");
      return false;
   }

   double server_risk = 0.0;
   double server_daily_loss = 0.0;
   double server_consecutive_losses = 0.0;
   double server_drawdown = 0.0;
   double number = 0.0;
   if(!ReadPresetValue(json, "min_skor", number)) return false;
   minimum_score = (int)number;
   if(!ReadPresetValue(json, "sl_atr", sl_atr)) return false;
   if(!ReadPresetValue(json, "rr", risk_reward)) return false;
   if(!ReadPresetValue(json, "breakeven_R", breakeven_r)) return false;
   if(!ReadPresetValue(json, "trailing_mulai_R", trailing_start_r)) return false;
   if(!ReadPresetValue(json, "trailing_atr", trailing_atr)) return false;
   if(!ReadPresetValue(json, "maks_transaksi_harian", number)) return false;
   max_transactions_daily = (int)number;
   if(!ReadPresetValue(json, "spread_maks_atr_persen", max_spread_atr_percent)) return false;
   if(!ReadPresetValue(json, "jam_mulai", number)) return false;
   trading_hour_start = (int)number;
   if(!ReadPresetValue(json, "jam_akhir", number)) return false;
   trading_hour_end = (int)number;
   if(!ReadPresetValue(json, "maks_tahan_candle", number)) return false;
   max_hold_candles = (int)number;
   if(!ReadPresetValue(json, "tutup_semua_jam", number)) return false;
   close_all_hour = (int)number;
   if(!ReadPresetValue(json, "tutup_jumat_jam", number)) return false;
   close_friday_hour = (int)number;
   if(!ReadPresetValue(json, "risiko_persen", server_risk)) return false;
   if(!ReadPresetValue(json, "maks_rugi_harian_persen", server_daily_loss)) return false;
   if(!ReadPresetValue(json, "maks_rugi_beruntun", server_consecutive_losses)) return false;
   if(!ReadPresetValue(json, "maks_drawdown_persen", server_drawdown)) return false;

   if(RisikoPersen <= 0.0 || RisikoPersen > 0.5 ||
      server_risk <= 0.0 || server_risk > 0.5)
   {
      Print("EA gagal dimulai: risiko_persen harus > 0 dan tidak boleh melebihi 0.5%.");
      return false;
   }
   if(sl_atr < 0.5 || sl_atr > 3.0)
   {
      Print("EA gagal dimulai: sl_atr harus berada pada rentang 0.5 sampai 3.0.");
      return false;
   }
   if(risk_reward < 1.0 || risk_reward > 4.0)
   {
      Print("EA gagal dimulai: rr harus berada pada rentang 1.0 sampai 4.0.");
      return false;
   }
   if(MaksRugiHarianPersen <= 0.0 || MaksRugiHarianPersen > 2.0 ||
      server_daily_loss <= 0.0 || server_daily_loss > 2.0)
   {
      Print("EA gagal dimulai: maks_rugi_harian_persen harus > 0 dan tidak boleh melebihi 2%.");
      return false;
   }
   if(MaksDrawdownPersen <= 0.0 || MaksDrawdownPersen > 10.0 ||
      server_drawdown <= 0.0 || server_drawdown > 10.0)
   {
      Print("EA gagal dimulai: maks_drawdown_persen harus > 0 dan tidak boleh melebihi 10%.");
      return false;
   }
   if(server_consecutive_losses < 1.0 || MaksRugiBeruntun < 1)
   {
      Print("EA gagal dimulai: batas rugi beruntun tidak valid.");
      return false;
   }
   if(minimum_score < 1 || minimum_score > 4 ||
      risk_reward <= trailing_start_r || breakeven_r <= 0.0 ||
      trailing_start_r <= 0.0 || trailing_atr <= 0.0 ||
      max_transactions_daily < 1 || max_spread_atr_percent <= 0.0 ||
      trading_hour_start < 0 || trading_hour_start > 23 ||
      trading_hour_end < 0 || trading_hour_end > 23 ||
      trading_hour_start >= trading_hour_end ||
      max_hold_candles < 0 || close_all_hour < 0 || close_all_hour > 23 ||
      close_friday_hour < 0 || close_friday_hour > 23)
   {
      Print("EA gagal dimulai: nilai aturan preset di luar rentang yang valid.");
      return false;
   }

   effective_risk_percent = MathMin(RisikoPersen, server_risk);
   effective_daily_loss_percent = MathMin(MaksRugiHarianPersen, server_daily_loss);
   effective_drawdown_percent = MathMin(MaksDrawdownPersen, server_drawdown);
   effective_consecutive_losses =
      (int)MathMin((double)MaksRugiBeruntun, server_consecutive_losses);
   active_mode_id = ModeId(active_mode);
   if(active_mode_id < 0)
   {
      Print("EA gagal dimulai: mode aktif tidak valid.");
      return false;
   }
   PrintFormat("Preset %s aktif: TF=%s, min_skor=%d, SL=%.2fxATR, RR=%.2f, "
               "BE=%.2fR, trailing=%.2fR/%.2fxATR, maks_transaksi=%d, "
               "spread_maks=%.2f%%ATR, jam=%02d-%02d, tahan=%d candle, "
               "tutup_jam=%d, Jumat=%d, risiko=%.2f%%, rugi_harian=%.2f%%, "
               "rugi_beruntun=%d, drawdown=%.2f%%.",
               active_mode, signal_timeframe, minimum_score, sl_atr, risk_reward,
               breakeven_r, trailing_start_r, trailing_atr, max_transactions_daily,
               max_spread_atr_percent, trading_hour_start, trading_hour_end,
               max_hold_candles, close_all_hour, close_friday_hour,
               effective_risk_percent, effective_daily_loss_percent,
               effective_consecutive_losses, effective_drawdown_percent);
   return true;
}

string GlobalKey(string suffix)
{
   return global_prefix + suffix;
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
   if(drawdown >= effective_drawdown_percent)
   {
      PrintFormat("EA dihentikan: drawdown %.2f%% mencapai batas %.2f%%.",
                  drawdown, effective_drawdown_percent);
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

int CountConsecutiveLosses(datetime from_time, datetime now)
{
   if(!HistorySelect(from_time, now))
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

bool GetSignal(string timeframe, string &signal, double &atr,
               double &signal_spread, datetime &candle_time,
               string &reason)
{
   char request[];
   char response[];
   string response_headers;
   ResetLastError();
   int status = WebRequest("GET", SignalUrl(), "", 3000,
                           request, response, response_headers);
   if(status != 200)
   {
      PrintFormat("Entry ditolak: WebRequest sinyal gagal, HTTP=%d, error=%d.", status, GetLastError());
      return false;
   }

   string json = CharArrayToString(response, 0, -1, CP_UTF8);
   if(JsonField(json, "mode") != active_mode ||
      JsonField(json, "tf") != timeframe)
   {
      Print("Entry ditolak: mode atau timeframe respons sinyal tidak sesuai preset aktif.");
      return false;
   }
   reason = JsonField(json, "alasan");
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
      PrintFormat("Tidak ada entry: sinyal_baru null. Alasan analisa: %s.", reason);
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

bool ReadBotControl(bool &enabled, string &mode)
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
   string enabled_field = JsonField(json, "enabled");
   mode = JsonField(json, "mode");
   if(enabled_field != "true" && enabled_field != "false")
   {
      Print("Bot nonaktif sementara: respons kontrol Flask tidak valid.");
      return false;
   }
   if(ModeId(mode) < 0)
   {
      Print("Bot nonaktif sementara: mode strategi Flask tidak valid.");
      return false;
   }
   enabled = enabled_field == "true";
   return true;
}

bool PublishPortfolio(bool bot_enabled, string bot_mode)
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
      string position_symbol = PositionGetString(POSITION_SYMBOL);
      double volume = PositionGetDouble(POSITION_VOLUME);
      double open_price = PositionGetDouble(POSITION_PRICE_OPEN);
      double stop_loss = PositionGetDouble(POSITION_SL);
      if(!first)
         positions += ",";
      first = false;
      positions += "{\"ticket\":" + (string)ticket;
      positions += ",\"symbol\":\"" + position_symbol + "\"";
      positions += ",\"side\":\"" + side + "\"";
      positions += ",\"volume\":" + DoubleToString(volume, 8);
      positions += ",\"open_price\":" + DoubleToString(open_price, 8);
      positions += ",\"current_price\":" + DoubleToString(PositionGetDouble(POSITION_PRICE_CURRENT), 8);
      positions += ",\"sl\":" + DoubleToString(stop_loss, 8);
      positions += ",\"tp\":" + DoubleToString(PositionGetDouble(POSITION_TP), 8);
      positions += ",\"profit\":" + DoubleToString(PositionGetDouble(POSITION_PROFIT), 2);
      positions += "}";
   }
   positions += "]";

   string history = "[";
   bool first_deal = true;
   if(HistorySelect(0, TimeCurrent()))
   {
      int deals_total = HistoryDealsTotal();
      int count_h = 0;
      for(int i = deals_total - 1; i >= 0 && count_h < 60; i--)
      {
         ulong deal_ticket = HistoryDealGetTicket(i);
         if(deal_ticket == 0)
            continue;
         ENUM_DEAL_ENTRY entry = (ENUM_DEAL_ENTRY)HistoryDealGetInteger(deal_ticket, DEAL_ENTRY);
         if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_OUT_BY && entry != DEAL_ENTRY_INOUT)
            continue;
         string deal_sym = HistoryDealGetString(deal_ticket, DEAL_SYMBOL);
         if(deal_sym != "" && deal_sym != Sym)
            continue;

         ENUM_DEAL_TYPE deal_type = (ENUM_DEAL_TYPE)HistoryDealGetInteger(deal_ticket, DEAL_TYPE);
         string side = (deal_type == DEAL_TYPE_BUY) ? "SELL" : "BUY";
         double vol = HistoryDealGetDouble(deal_ticket, DEAL_VOLUME);
         double close_pr = HistoryDealGetDouble(deal_ticket, DEAL_PRICE);
         double profit = HistoryDealGetDouble(deal_ticket, DEAL_PROFIT) +
                         HistoryDealGetDouble(deal_ticket, DEAL_COMMISSION) +
                         HistoryDealGetDouble(deal_ticket, DEAL_SWAP);
         datetime deal_time = (datetime)HistoryDealGetInteger(deal_ticket, DEAL_TIME);
         string deal_comment = HistoryDealGetString(deal_ticket, DEAL_COMMENT);
         long pos_id = HistoryDealGetInteger(deal_ticket, DEAL_POSITION_ID);

         double open_pr = close_pr;
         for(int j = 0; j < deals_total; j++)
         {
            ulong in_ticket = HistoryDealGetTicket(j);
            if(HistoryDealGetInteger(in_ticket, DEAL_POSITION_ID) == pos_id)
            {
               if((ENUM_DEAL_ENTRY)HistoryDealGetInteger(in_ticket, DEAL_ENTRY) == DEAL_ENTRY_IN)
               {
                  open_pr = HistoryDealGetDouble(in_ticket, DEAL_PRICE);
                  break;
               }
            }
         }

         if(!first_deal)
            history += ",";
         first_deal = false;
         history += "{\"id\":" + (string)deal_ticket;
         history += ",\"symbol\":\"" + (deal_sym == "" ? Sym : deal_sym) + "\"";
         history += ",\"side\":\"" + side + "\"";
         history += ",\"volume\":" + DoubleToString(vol, 2);
         history += ",\"open_price\":" + DoubleToString(open_pr, 2);
         history += ",\"close_price\":" + DoubleToString(close_pr, 2);
         history += ",\"sl\":0.0";
         history += ",\"tp\":0.0";
         history += ",\"profit\":" + DoubleToString(profit, 2);
         history += ",\"pips\":" + DoubleToString(MathAbs(close_pr - open_pr), 2);
         history += ",\"exit_reason\":\"" + (deal_comment == "" ? "MT5 Deal" : deal_comment) + "\"";
         history += ",\"closed_at\":\"" + TimeToString(deal_time, TIME_DATE|TIME_SECONDS) + "\"";
         history += ",\"status\":\"" + (profit >= 0 ? "WIN" : "LOSS") + "\"";
         history += "}";
         count_h++;
      }
   }
   history += "]";

   string json = "{\"is_demo\":true";
   json += ",\"bot_enabled\":" + (bot_enabled ? "true" : "false");
   json += ",\"bot_mode\":\"" + bot_mode + "\"";
   json += ",\"balance\":" + DoubleToString(AccountInfoDouble(ACCOUNT_BALANCE), 2);
   json += ",\"equity\":" + DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2);
   json += ",\"margin\":" + DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN), 2);
   json += ",\"free_margin\":" + DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2);
   json += ",\"currency\":\"" + AccountInfoString(ACCOUNT_CURRENCY) + "\"";
   json += ",\"contract_size\":" +
           DoubleToString(SymbolInfoDouble(Sym, SYMBOL_TRADE_CONTRACT_SIZE), 8);
   json += ",\"positions\":" + positions;
   json += ",\"history\":" + history + "}";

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

string PositionPlanKey(ulong ticket, string suffix)
{
   return StringFormat("%sP%I64u_%s", global_prefix, ticket, suffix);
}

bool StorePositionPlan(ulong ticket, double atr, double breakeven,
                       double trailing_start, double trail_atr,
                       int mode_id, int max_hold, int timeframe_seconds,
                       double entry_spread)
{
   if(ticket == 0 || !PositionSelectByTicket(ticket))
      return false;
   if(GlobalVariableCheck(PositionPlanKey(ticket, "R")))
      return true;
   double entry = PositionGetDouble(POSITION_PRICE_OPEN);
   double stop_loss = PositionGetDouble(POSITION_SL);
   double risk_distance = MathAbs(entry - stop_loss);
   if(risk_distance <= 0.0 || atr <= 0.0 || timeframe_seconds <= 0)
   {
      PrintFormat("Peringatan: rencana trailing posisi %I64u tidak disimpan karena SL/ATR tidak valid.", ticket);
      return false;
   }

   GlobalVariableSet(PositionPlanKey(ticket, "R"), risk_distance);
   GlobalVariableSet(PositionPlanKey(ticket, "A"), atr);
   GlobalVariableSet(PositionPlanKey(ticket, "B"), breakeven);
   GlobalVariableSet(PositionPlanKey(ticket, "S"), trailing_start);
   GlobalVariableSet(PositionPlanKey(ticket, "D"), trail_atr);
   GlobalVariableSet(PositionPlanKey(ticket, "H"), PositionGetDouble(POSITION_PRICE_CURRENT));
   GlobalVariableSet(PositionPlanKey(ticket, "M"), mode_id);
   GlobalVariableSet(PositionPlanKey(ticket, "N"), max_hold);
   GlobalVariableSet(PositionPlanKey(ticket, "T"), timeframe_seconds);
   GlobalVariableSet(PositionPlanKey(ticket, "W"), entry_spread);
   return true;
}

bool LoadPositionPlan(ulong ticket, double entry, double stop_loss,
                      double &risk_distance, double &atr,
                      double &position_breakeven, double &position_trailing_start,
                      double &position_trailing_atr, int &mode_id,
                      int &position_max_hold, int &timeframe_seconds,
                      double &entry_spread)
{
   string suffixes[] = {"R", "A", "B", "S", "D", "M", "N", "T", "W"};
   bool complete = true;
   for(int index = 0; index < ArraySize(suffixes); index++)
      if(!GlobalVariableCheck(PositionPlanKey(ticket, suffixes[index])))
         complete = false;

   if(complete)
   {
      risk_distance = GlobalVariableGet(PositionPlanKey(ticket, "R"));
      atr = GlobalVariableGet(PositionPlanKey(ticket, "A"));
      position_breakeven = GlobalVariableGet(PositionPlanKey(ticket, "B"));
      position_trailing_start = GlobalVariableGet(PositionPlanKey(ticket, "S"));
      position_trailing_atr = GlobalVariableGet(PositionPlanKey(ticket, "D"));
      mode_id = (int)GlobalVariableGet(PositionPlanKey(ticket, "M"));
      position_max_hold = (int)GlobalVariableGet(PositionPlanKey(ticket, "N"));
      timeframe_seconds = (int)GlobalVariableGet(PositionPlanKey(ticket, "T"));
      entry_spread = GlobalVariableGet(PositionPlanKey(ticket, "W"));
      return risk_distance > 0.0 && atr > 0.0 &&
             position_breakeven > 0.0 && position_trailing_start > 0.0 &&
             position_trailing_atr > 0.0 && timeframe_seconds > 0;
   }

   risk_distance = MathAbs(entry - stop_loss);
   atr = risk_distance / sl_atr;
   if(risk_distance <= 0.0 || atr <= 0.0)
      return false;
   mode_id = active_mode_id;
   position_breakeven = breakeven_r;
   position_trailing_start = trailing_start_r;
   position_trailing_atr = trailing_atr;
   position_max_hold = max_hold_candles;
   timeframe_seconds = signal_timeframe_seconds;
   MqlTick current_tick;
   entry_spread = SymbolInfoTick(Sym, current_tick) ? current_tick.ask - current_tick.bid : 0.0;
   PrintFormat("Peringatan: rencana posisi lama %I64u dipulihkan dari preset EA saat ini.", ticket);
   return StorePositionPlan(ticket, atr, position_breakeven,
                            position_trailing_start, position_trailing_atr,
                            mode_id, position_max_hold, timeframe_seconds,
                            entry_spread);
}

void ManageOpenPositions()
{
   double point = SymbolInfoDouble(Sym, SYMBOL_POINT);
   int digits = (int)SymbolInfoInteger(Sym, SYMBOL_DIGITS);
   if(point <= 0.0)
      return;
   datetime now = TimeTradeServer();
   MqlDateTime clock;
   TimeToStruct(now, clock);

   for(int index = PositionsTotal() - 1; index >= 0; index--)
   {
      ulong ticket = PositionGetTicket(index);
      if(ticket == 0 || PositionGetString(POSITION_SYMBOL) != Sym ||
         (ulong)PositionGetInteger(POSITION_MAGIC) != MagicNumber)
         continue;

      bool daily_close = close_all_hour > 0 && clock.hour >= close_all_hour;
      bool friday_close = clock.day_of_week == 5 && close_friday_hour > 0 &&
                          clock.hour >= close_friday_hour;
      if(daily_close || friday_close)
      {
         PrintFormat("Menutup posisi %I64u sesuai batas waktu preset %s.",
                     ticket, daily_close ? "tutup_semua_jam" : "tutup_jumat_jam");
         if(!trade.PositionClose(ticket, (ulong)Deviation))
            PrintFormat("Peringatan: penutupan jadwal posisi %I64u gagal, retcode=%u (%s).",
                        ticket, trade.ResultRetcode(), trade.ResultRetcodeDescription());
         continue;
      }

      double entry = PositionGetDouble(POSITION_PRICE_OPEN);
      double current_sl = PositionGetDouble(POSITION_SL);
      double take_profit = PositionGetDouble(POSITION_TP);
      if(current_sl <= 0.0 || take_profit <= 0.0)
      {
         PrintFormat("Peringatan: posisi %I64u tidak memiliki SL atau TP; trailing dilewati.", ticket);
         continue;
      }
      double risk_distance = 0.0;
      double atr = 0.0;
      double position_breakeven = 0.0;
      double position_trailing_start = 0.0;
      double position_trailing_atr = 0.0;
      int position_mode = 0;
      int position_max_hold = 0;
      int timeframe_seconds = 0;
      double entry_spread = 0.0;
      if(!LoadPositionPlan(ticket, entry, current_sl, risk_distance, atr,
                           position_breakeven, position_trailing_start,
                           position_trailing_atr, position_mode,
                           position_max_hold, timeframe_seconds, entry_spread))
      {
         PrintFormat("Peringatan: parameter rencana posisi %I64u tidak tersedia.", ticket);
         continue;
      }

      if(position_max_hold > 0)
      {
         datetime opened_at = (datetime)PositionGetInteger(POSITION_TIME);
         ENUM_TIMEFRAMES position_period = TimeframeBySeconds(timeframe_seconds);
         int entry_bar = iBarShift(Sym, position_period, opened_at, false);
         int current_bar = iBarShift(Sym, position_period, now, false);
         int elapsed_candles = entry_bar >= 0 && current_bar >= 0
            ? entry_bar - current_bar
            : (int)((now - opened_at) / timeframe_seconds);
         if(elapsed_candles >= position_max_hold)
         {
            PrintFormat("Menutup posisi %I64u setelah %d candle mode %s.",
                        ticket, elapsed_candles, EnumToString((ENUM_MODE)position_mode));
            if(!trade.PositionClose(ticket, (ulong)Deviation))
               PrintFormat("Peringatan: penutupan maksimum candle posisi %I64u gagal, retcode=%u (%s).",
                           ticket, trade.ResultRetcode(), trade.ResultRetcodeDescription());
            continue;
         }
      }

      ENUM_POSITION_TYPE type =
         (ENUM_POSITION_TYPE)PositionGetInteger(POSITION_TYPE);
      MqlTick tick;
      if(!SymbolInfoTick(Sym, tick))
         continue;
      bool is_buy = type == POSITION_TYPE_BUY;
      double market_price = is_buy ? tick.bid : tick.ask;
      double favorable_distance = is_buy ? market_price - entry : entry - market_price;
      double progress_r = favorable_distance / risk_distance;
      string best_key = PositionPlanKey(ticket, "H");
      double best_price = GlobalVariableCheck(best_key)
         ? GlobalVariableGet(best_key) : market_price;
      if(is_buy && market_price > best_price)
         best_price = market_price;
      if(!is_buy && market_price < best_price)
         best_price = market_price;
      GlobalVariableSet(best_key, best_price);

      double candidate_sl = current_sl;
      bool should_modify = false;
      if(progress_r >= position_breakeven)
      {
         double be_buffer = MathMax(entry_spread, point * 10);
         candidate_sl = is_buy ? entry + be_buffer : entry - be_buffer;
         should_modify = true;
      }
      if(progress_r >= position_trailing_start)
      {
         double trailing_candidate = is_buy
            ? best_price - atr * position_trailing_atr
            : best_price + atr * position_trailing_atr;
         candidate_sl = is_buy
            ? MathMax(candidate_sl, trailing_candidate)
            : MathMin(candidate_sl, trailing_candidate);
         should_modify = true;
      }
      if(!should_modify)
         continue;

      candidate_sl = NormalizeDouble(candidate_sl, digits);
      if(MathAbs(candidate_sl - current_sl) < 0.10)
         continue;
      if(is_buy && candidate_sl <= current_sl + point * 0.5)
         continue;
      if(!is_buy && candidate_sl >= current_sl - point * 0.5)
         continue;

      if((is_buy && candidate_sl > entry && market_price <= candidate_sl) ||
         (!is_buy && candidate_sl < entry && market_price >= candidate_sl))
      {
         PrintFormat("SL trailing/BE posisi %I64u terlewati saat koreksi harga; menutup posisi.",
                     ticket);
         if(!trade.PositionClose(ticket, (ulong)Deviation))
            PrintFormat("Peringatan: tutup posisi %I64u gagal, retcode=%u (%s).",
                        ticket, trade.ResultRetcode(), trade.ResultRetcodeDescription());
         continue;
      }

      double stop_level =
         (double)SymbolInfoInteger(Sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
      double freeze_level =
         (double)SymbolInfoInteger(Sym, SYMBOL_TRADE_FREEZE_LEVEL) * point;
      double minimum_distance = MathMax(stop_level, freeze_level + point);
      if((is_buy && market_price - candidate_sl < minimum_distance) ||
         (!is_buy && candidate_sl - market_price < minimum_distance))
         continue;

      bool modified = trade.PositionModify(ticket, candidate_sl, take_profit);
      uint retcode = trade.ResultRetcode();
      if(!modified || (retcode != TRADE_RETCODE_DONE &&
                       retcode != TRADE_RETCODE_NO_CHANGES))
      {
         PrintFormat("Trailing SL posisi %I64u gagal diperbarui, retcode=%u (%s).",
                     ticket, retcode, trade.ResultRetcodeDescription());
         continue;
      }
      PrintFormat("Manajemen posisi %I64u (%s): SL digeser ke %.5f; TP tetap %.5f. Retcode=%u (%s).",
                  ticket, EnumToString((ENUM_MODE)position_mode), candidate_sl,
                  take_profit, trade.ResultRetcode(),
                  trade.ResultRetcodeDescription());
   }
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

   MqlDateTime parts;
   TimeToStruct(now, parts);
   if(GunakanFilterJam && (parts.hour < trading_hour_start || parts.hour >= trading_hour_end))
   {
      Reject(StringFormat("di luar jam trading server broker %02d-%02d.",
                          trading_hour_start, trading_hour_end));
      return;
   }

   string signal;
   double atr = 0.0;
   double signal_spread = 0.0;
   datetime candle_time = 0;
   string reason = "";
   if(!GetSignal(signal_timeframe, signal, atr, signal_spread, candle_time, reason))
      return;

   string candle_key = GlobalKey("candle_" + signal_timeframe);
   double previous_candle = GlobalVariableCheck(candle_key)
      ? GlobalVariableGet(candle_key)
      : 0.0;
   if((double)candle_time <= previous_candle)
   {
      return;
   }
   PrintFormat("Analisa %s (%s): sinyal %s, skor minimum %d, alasan: %s. Candle tertutup %s.",
               active_mode, signal_timeframe, signal, minimum_score, reason,
               TimeToString(candle_time));

   if(HasMatchingExposure())
      return;

   double equity = AccountInfoDouble(ACCOUNT_EQUITY);
   double daily_loss_limit = day_equity * effective_daily_loss_percent / 100.0;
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
   if(transactions_today >= max_transactions_daily)
   {
      Reject(StringFormat("jumlah transaksi hari ini %d mencapai batas %d.",
                          transactions_today, max_transactions_daily));
      return;
   }

   int consecutive_losses = CountConsecutiveLosses(day_start, now);
   if(consecutive_losses < 0)
      return;
   if(!AbaikanBatasRugiBeruntun && active_mode != "nekat" && consecutive_losses >= effective_consecutive_losses)
   {
      Reject(StringFormat("rugi beruntun hari ini %d mencapai batas %d.",
                          consecutive_losses, effective_consecutive_losses));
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
   double max_spread = MathMax(atr * max_spread_atr_percent / 100.0, 0.45);
   if(spread > max_spread)
   {
      Reject(StringFormat("spread %.5f melebihi batas toleransi %.5f (%.2f%% ATR / min 0.45).",
                          spread, max_spread, max_spread_atr_percent));
      return;
   }

   double point = SymbolInfoDouble(Sym, SYMBOL_POINT);
   double tick_size = SymbolInfoDouble(Sym, SYMBOL_TRADE_TICK_SIZE);
   double tick_value = SymbolInfoDouble(Sym, SYMBOL_TRADE_TICK_VALUE);
   double contract_size = SymbolInfoDouble(Sym, SYMBOL_TRADE_CONTRACT_SIZE);
   double volume_min = SymbolInfoDouble(Sym, SYMBOL_VOLUME_MIN);
   double volume_max = SymbolInfoDouble(Sym, SYMBOL_VOLUME_MAX);
   double volume_step = SymbolInfoDouble(Sym, SYMBOL_VOLUME_STEP);
   int digits = (int)SymbolInfoInteger(Sym, SYMBOL_DIGITS);
   if(point <= 0.0 || tick_size <= 0.0 ||
      contract_size <= 0.0 ||
      volume_min <= 0.0 || volume_max < volume_min || volume_step <= 0.0)
   {
      Reject("spesifikasi tick, volume, atau point dari broker tidak valid.");
      return;
   }

   double entry = signal == "BUY" ? tick.ask : tick.bid;
   double stop_distance = sl_atr * atr;
   double target_distance = risk_reward * stop_distance;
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

   double balance = AccountInfoDouble(ACCOUNT_BALANCE);
   double risk_amount = balance * effective_risk_percent / 100.0;
   ENUM_ORDER_TYPE order_type = signal == "BUY" ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   double one_lot_stop_result = 0.0;
   ResetLastError();
   if(!OrderCalcProfit(order_type, Sym, 1.0, entry, stop_loss,
                       one_lot_stop_result))
   {
      Reject(StringFormat("OrderCalcProfit untuk estimasi rugi 1 lot gagal, error=%d.",
                          GetLastError()));
      return;
   }
   double loss_per_lot = MathAbs(one_lot_stop_result);
   if(risk_amount <= 0.0 || loss_per_lot <= 0.0)
   {
      Reject("nilai risiko atau potensi rugi per lot tidak valid.");
      return;
   }
   if(one_lot_stop_result >= 0.0)
   {
      Reject("OrderCalcProfit tidak memperkirakan kerugian pada harga SL; entry dibatalkan.");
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

   double final_stop_result = 0.0;
   ResetLastError();
   if(!OrderCalcProfit(order_type, Sym, volume, entry, stop_loss,
                       final_stop_result))
   {
      Reject(StringFormat("OrderCalcProfit untuk validasi lot akhir gagal, error=%d.",
                          GetLastError()));
      return;
   }
   double final_stop_risk = MathMax(0.0, -final_stop_result);
   if(final_stop_result >= 0.0 || final_stop_risk > risk_amount * 1.5)
   {
      Reject(StringFormat("risiko lot akhir %.2f melebihi batas pengaman %.2f (target %.2f); order dibatalkan.",
                          final_stop_risk, risk_amount * 1.5, risk_amount));
      return;
   }
   PrintFormat("Sizing %s: saldo=%.2f risiko=%.2f%% target=%.2f tick_size=%.8f tick_value=%.8f contract_size=%.2f rugi_1_lot_di_SL=%.2f volume=%.8f risiko_akhir=%.2f.",
               signal, balance, effective_risk_percent, risk_amount, tick_size,
               tick_value, contract_size, loss_per_lot, volume, final_stop_risk);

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

   pending_atr = atr;
   pending_breakeven_r = breakeven_r;
   pending_trailing_start_r = trailing_start_r;
   pending_trailing_atr = trailing_atr;
   pending_mode_id = active_mode_id;
   pending_max_hold_candles = max_hold_candles;
   pending_timeframe_seconds = signal_timeframe_seconds;
   pending_entry_spread = spread;
   string order_comment = "XAU " + active_mode;
   bool sent = signal == "BUY"
      ? trade.Buy(volume, Sym, entry, stop_loss, take_profit, order_comment)
      : trade.Sell(volume, Sym, entry, stop_loss, take_profit, order_comment);
   uint retcode = trade.ResultRetcode();
   PrintFormat("Order %s mode %s dikirim: volume=%.8f entry=%.5f SL=%.5f TP=%.5f; alasan: %s; retcode=%u (%s).",
               signal, active_mode,
               volume, entry, stop_loss, take_profit, reason,
               retcode, trade.ResultRetcodeDescription());
   if(!sent || (retcode != TRADE_RETCODE_DONE &&
                retcode != TRADE_RETCODE_DONE_PARTIAL &&
                retcode != TRADE_RETCODE_PLACED))
   {
      Reject(StringFormat("broker tidak menerima order, retcode=%u (%s).",
                          retcode, trade.ResultRetcodeDescription()));
      return;
   }
   GlobalVariableSet(candle_key, (double)candle_time);

   if(retcode == TRADE_RETCODE_PLACED)
      Print("Order masih berstatus placed; verifikasi SL/TP dilakukan saat posisi terisi.");
   else
   {
      ulong position_ticket = FindMatchingPosition();
      if(position_ticket == 0 ||
         !StorePositionPlan(position_ticket, atr, breakeven_r,
                            trailing_start_r, trailing_atr, pending_mode_id,
                            pending_max_hold_candles, pending_timeframe_seconds,
                            pending_entry_spread))
         Print("Peringatan: order terisi tetapi preset breakeven/trailing gagal disimpan.");
   }
}

int OnInit()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
   {
      Print("EA hanya untuk akun demo");
      return INIT_FAILED;
   }

   active_mode = ModeName(ModeTrading);
   if(active_mode == "" || PollDetik < 1 || Deviation < 0 || Sym == "")
   {
      Print("EA gagal dimulai: konfigurasi input tidak valid.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(!SymbolSelect(Sym, true))
   {
      PrintFormat("EA gagal dimulai: simbol %s tidak tersedia.", Sym);
      return INIT_FAILED;
   }

   if(!LoadPreset())
      return INIT_FAILED;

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

   PrintFormat("EksekusiXau aktif khusus akun demo. Simbol=%s, mode=%s, timeframe=%s, polling=%d detik.",
               Sym, active_mode, signal_timeframe, PollDetik);
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void DeletePositionPlan(ulong ticket)
{
   string suffixes[] = {"R", "A", "B", "S", "D", "H", "M", "N", "T", "W"};
   for(int index = 0; index < ArraySize(suffixes); index++)
   {
      string key = PositionPlanKey(ticket, suffixes[index]);
      if(GlobalVariableCheck(key))
         GlobalVariableDel(key);
   }
}

void ExecutePendingCommands()
{
   char request[];
   char response[];
   string response_headers;
   ResetLastError();
   int status = WebRequest("GET", "http://127.0.0.1:5000/api/trade/commands",
                           "", 2000, request, response, response_headers);
   if(status != 200)
      return;

   string json = CharArrayToString(response, 0, -1, CP_UTF8);
   if(StringFind(json, "\"commands\":[]") >= 0 || StringFind(json, "\"commands\": []") >= 0)
      return;

   if(StringFind(json, "\"CLOSE_ALL\"") >= 0)
   {
      Print("Menerima perintah TUTUP SEMUA POSISI dari XAU Terminal.");
      trade.SetExpertMagicNumber(MagicNumber);
      for(int i = PositionsTotal() - 1; i >= 0; i--)
      {
         ulong t = PositionGetTicket(i);
         if(t != 0 && PositionGetString(POSITION_SYMBOL) == Sym)
            trade.PositionClose(t, (ulong)Deviation);
      }
      return;
   }

   if(StringFind(json, "\"CLOSE_ONE\"") >= 0)
   {
      string ticket_str = JsonField(json, "ticket");
      ulong t = (ulong)StringToInteger(ticket_str);
      if(t != 0)
      {
         PrintFormat("Menerima perintah TUTUP POSISI #%I64u dari XAU Terminal.", t);
         trade.SetExpertMagicNumber(MagicNumber);
         trade.PositionClose(t, (ulong)Deviation);
      }
      return;
   }

   if(StringFind(json, "\"OPEN\"") >= 0)
   {
      string side = JsonField(json, "side");
      StringToUpper(side);
      double volume = 0.10;
      JsonNumber(json, "volume", volume);
      double sl_pts = 0.0;
      JsonNumber(json, "sl_points", sl_pts);
      double tp_pts = 0.0;
      JsonNumber(json, "tp_points", tp_pts);

      int digits = (int)SymbolInfoInteger(Sym, SYMBOL_DIGITS);
      double point = SymbolInfoDouble(Sym, SYMBOL_POINT);
      double stop_level = (double)SymbolInfoInteger(Sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
      double vol_min = SymbolInfoDouble(Sym, SYMBOL_VOLUME_MIN);
      double vol_max = SymbolInfoDouble(Sym, SYMBOL_VOLUME_MAX);
      double vol_step = SymbolInfoDouble(Sym, SYMBOL_VOLUME_STEP);

      volume = FloorVolume(MathMax(vol_min, MathMin(volume, vol_max)), vol_step, VolumeDigits(vol_step));

      trade.SetExpertMagicNumber(MagicNumber);
      trade.SetDeviationInPoints((ulong)Deviation);
      trade.SetTypeFillingBySymbol(Sym);

      double entry = (side == "BUY") ? SymbolInfoDouble(Sym, SYMBOL_ASK) : SymbolInfoDouble(Sym, SYMBOL_BID);
      double sl = 0.0;
      double tp = 0.0;

      if(sl_pts > 0.0)
      {
         double dist_sl = MathMax(sl_pts, stop_level + point * 2);
         sl = NormalizeDouble((side == "BUY") ? entry - dist_sl : entry + dist_sl, digits);
      }
      if(tp_pts > 0.0)
      {
         double dist_tp = MathMax(tp_pts, stop_level + point * 2);
         tp = NormalizeDouble((side == "BUY") ? entry + dist_tp : entry - dist_tp, digits);
      }

      string order_comment = "Manual Terminal";
      bool res = false;
      if(side == "BUY")
         res = trade.Buy(volume, Sym, entry, sl, tp, order_comment);
      else if(side == "SELL")
         res = trade.Sell(volume, Sym, entry, sl, tp, order_comment);

      PrintFormat("Eksekusi order manual %s %.2f lot (SL=%.2f, TP=%.2f) retcode=%u (%s)",
                  side, volume, sl, tp, trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }
}

void OnTimer()
{
   if(AccountInfoInteger(ACCOUNT_TRADE_MODE) != ACCOUNT_TRADE_MODE_DEMO)
   {
      Print("EA dihentikan: akun bukan akun demo.");
      ExpertRemove();
      return;
   }
   ExecutePendingCommands();
   bool bot_enabled = false;
   string requested_mode = active_mode;
   bool control_available = ReadBotControl(bot_enabled, requested_mode);
   if(!control_available)
      bot_enabled = false;
   else if(requested_mode != active_mode)
   {
      string previous_mode = active_mode;
      active_mode = requested_mode;
      if(!LoadPreset())
      {
         active_mode = previous_mode;
         bot_enabled = false;
         PrintFormat("Mode baru %s tidak diterapkan; posisi terbuka tetap memakai preset tersimpan.",
                     requested_mode);
      }
      else
      {
         PrintFormat("Mode bot diubah menjadi %s; preset baru berlaku hanya untuk entry berikutnya.",
                     active_mode);
      }
   }
   PublishPortfolio(bot_enabled, active_mode);
   ManageOpenPositions();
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
   long position_identifier =
      (long)HistoryDealGetInteger(transaction.deal, DEAL_POSITION_ID);
   if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_OUT_BY)
   {
      DeletePositionPlan((ulong)transaction.position);
      if((ulong)transaction.position != (ulong)position_identifier)
         DeletePositionPlan((ulong)position_identifier);
      return;
   }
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
   {
      if(pending_atr > 0.0)
         StorePositionPlan(ticket, pending_atr, pending_breakeven_r,
                           pending_trailing_start_r, pending_trailing_atr,
                           pending_mode_id, pending_max_hold_candles,
                           pending_timeframe_seconds, pending_entry_spread);
      return;
   }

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
