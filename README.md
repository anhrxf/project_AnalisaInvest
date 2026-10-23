# XAU Terminal

Web terminal analisa XAUUSD dari MetaTrader 5 desktop lokal. Web dijalankan dengan Node.js dan `npm run dev`; Flask lokal menerima data market dan portofolio dari EA MQL5. API key eksternal tidak diperlukan.

## Menjalankan web

Gunakan Node.js 20 atau lebih baru:

```powershell
npm run dev
```

Buka `http://127.0.0.1:8000`.

## Hubungkan MetaTrader 5

1. Buka MetaTrader 5, login ke broker, dan buka chart XAUUSD (atau nama simbol emas yang disediakan broker).
2. Dari MT5 pilih **File > Open Data Folder**, lalu salin `mt5\XauBridge.mq5` ke folder `MQL5\Experts`.
3. Buka MetaEditor, buka `XauBridge.mq5`, lalu compile dengan F7.
4. Di MT5 buka **Tools > Options > Expert Advisors**, aktifkan **Allow WebRequest for listed URL**, lalu tambahkan:

   `http://127.0.0.1:8000`

5. Pasang EA `XauBridge` pada chart XAUUSD. Aktifkan **Algo Trading** dan izinkan automated trading pada properti EA. EA ini hanya mengirim data; tidak mengirim order.
6. Jika simbol broker memiliki suffix, jalankan web dengan nama simbol tersebut sebelum memasang EA:

```powershell
$env:MT5_SYMBOL = "XAUUSD.a"
npm run dev
```

Ganti contoh suffix dengan nama simbol persis yang tersedia di Market Watch. Default adalah `XAUUSD`.

## Eksekusi otomatis khusus akun demo

EA `mt5\EksekusiXau.mq5` menempatkan order hanya jika terminal melaporkan akun demo. EA akan menolak startup pada akun real. Tetap uji di Strategy Tester atau akun demo terlebih dahulu; sinyal teknikal tidak menjamin profit.

1. Jalankan Flask yang menerima data dari `mt5\kirimXau.mq5` serta menyediakan endpoint `/api/sinyal`, portofolio, dan kontrol bot:

   ```powershell
   python server.py
   ```

2. Pastikan `mt5\kirimXau.mq5` tetap berjalan dan mengirim candle serta tick ke Flask. Jalankan EA pengirim dan `EksekusiXau` pada chart terpisah untuk simbol yang sama.
3. Salin `mt5\EksekusiXau.mq5` ke `MQL5\Experts`, buka di MetaEditor, lalu compile dengan F7.
4. Pada **Tools > Options > Expert Advisors**, izinkan WebRequest untuk `http://127.0.0.1:5000`.
5. Login ke akun demo MT5, pasang `EksekusiXau` pada chart simbol yang sesuai, dan cek tab **Experts**. Mode awal dapat ditentukan dari input `ModeTrading`; setelah portofolio terhubung, mode Scalping, Day Trade, dan Swing juga dapat dipilih dari dashboard. Mode pilihan berlaku untuk entry berikutnya; posisi terbuka tetap menggunakan aturan saat entry.

Preset strategi:

| Mode | Timeframe sinyal | SL awal | TP | Breakeven aktif | Trailing aktif | Jarak trailing |
|---|---:|---:|---:|---:|---:|---:|
| Scalping | M15 | 1,0×ATR | 1,5R | +0,5R | +1R | 0,5×ATR |
| Day Trade | H1 | 1,5×ATR | 2R | +0,75R | +1R | 0,75×ATR |
| Swing | H4 | 2,0×ATR | 3R | +1R | +1,5R | 1,5×ATR |

Semua mode menggunakan risiko target 0,25% per transaksi, batas rugi harian 1%, maksimal 3 rugi beruntun, dan batas drawdown 5%. Jam trading dan penutupan terjadwal mengikuti waktu server broker. Sinyal baru ditolak jika harga candle tertutup berjarak lebih dari 3 ATR dari SMA50, agar bot tidak mengejar pergerakan yang sudah terlalu jauh. Saat breakeven/trailing aktif, EA hanya mengetatkan SL; TP tidak digeser. Jarak trailing menggunakan ATR saat posisi dibuka, dan nama mode serta ATR posisi disimpan pada Global Variables MT5 agar aturan posisi tetap berlaku setelah EA restart atau input mode diubah. Ukuran lot dihitung dari estimasi rugi `OrderCalcProfit` broker untuk jarak entry-ke-SL, menggunakan saldo akun, lalu dibulatkan ke bawah sesuai langkah volume broker. EA mengecek lagi estimasi rugi lot hasil akhir dan membatalkan order jika hasilnya melebihi 1,5× target risiko atau perhitungan broker gagal. Risiko aktual dapat bertambah akibat slippage, gap harga, swap, atau komisi; SL bukan jaminan harga eksekusi.

Dashboard portofolio menerima saldo, ekuitas, margin, ukuran kontrak, dan posisi dari EA eksekusi. Tombol **Aktifkan bot demo** dan pilihan mode hanya tersedia saat feed akun demo tersambung; status aktif menunggu konfirmasi mode dari EA. Bot dimulai nonaktif setelah Flask dimulai ulang. Tombol nonaktif mencegah entry baru, tetapi posisi yang sudah terbuka tetap dikelola oleh TP, SL, breakeven, dan trailing preset saat entry.

Uji API setelah Flask berjalan dan data candle dari EA tersedia:

- Buka `http://127.0.0.1:5000/api/preset?mode=scalping`; respons JSON memuat preset Scalping dan batas global. Gunakan `daytrade` atau `swing` untuk preset lain.
- Buka `http://127.0.0.1:5000/api/bandingkan`; hasil membandingkan ketiga preset dan menampilkan peringatan sampel kecil bila transaksi kurang dari 100.
- Untuk simulasi satu mode, gunakan `http://127.0.0.1:5000/api/backtest_v2?mode=daytrade`.
- Endpoint preset/sinyal menolak mode yang tidak dikenal dengan HTTP 400. Backtest memerlukan histori candle yang cukup untuk timeframe masing-masing mode.

EA ini tidak mengganti atau mengubah EA pengirim data. Ia tidak memiliki mode live: pemeriksaan akun demo dilakukan saat inisialisasi dan setiap timer. Jangan mengubah pemeriksaan tersebut untuk menjalankannya di akun real.

## Fitur

- Tick bid/ask, spread, OHLC candle, dan tick volume dari terminal broker.
- Chart candlestick dengan overlay SMA 20 dan SMA 50.
- Timeframe M1, M5, M15, M30, H1, H4, dan D1.
- SMA 20/50, RSI 14, ATR 14, MACD 12/26, dan ringkasan tren.
- Refresh otomatis lokal tiap 5 detik dan manual. Data tidak dikirim ke layanan eksternal.

Harga, timezone, spread, contract size, dan ketersediaan histori mengikuti broker/terminal. Aplikasi tidak menjamin harga atau hasil transaksi. XAUUSD berisiko tinggi; gunakan akun demo untuk pengujian dan periksa spesifikasi kontrak broker.

Jalankan tes Node.js dengan `npm test` dan seluruh tes Flask dengan `python -m unittest discover -s test`.
