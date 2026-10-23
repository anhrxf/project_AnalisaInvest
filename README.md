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
5. Login ke akun demo MT5, pasang `EksekusiXau` pada chart simbol yang sesuai, dan cek tab **Experts**. Pengaturan default menggunakan H1, risiko 0,25% per transaksi, SL berbasis ATR, target 2R, maksimal tiga transaksi sehari, dan berhenti pada batas rugi/drawdown.

Dashboard portofolio menerima saldo, ekuitas, margin, dan posisi dari EA eksekusi. Tombol **Aktifkan bot demo** hanya tersedia saat feed akun demo tersambung; status aktif menunggu konfirmasi dari EA. Bot dimulai nonaktif setelah Flask dimulai ulang. Tombol nonaktif mencegah entry baru, tetapi tidak menutup posisi yang sudah terbuka; SL/TP tetap dikelola MT5.

EA ini tidak mengganti atau mengubah EA pengirim data. Ia tidak memiliki mode live: pemeriksaan akun demo dilakukan saat inisialisasi dan setiap timer. Jangan mengubah pemeriksaan tersebut untuk menjalankannya di akun real.

## Fitur

- Tick bid/ask, spread, OHLC candle, dan tick volume dari terminal broker.
- Chart candlestick dengan overlay SMA 20 dan SMA 50.
- Timeframe M1, M5, M15, M30, H1, H4, dan D1.
- SMA 20/50, RSI 14, ATR 14, MACD 12/26, dan ringkasan tren.
- Refresh otomatis lokal tiap 5 detik dan manual. Data tidak dikirim ke layanan eksternal.

Harga, timezone, spread, contract size, dan ketersediaan histori mengikuti broker/terminal. Aplikasi tidak menjamin harga atau hasil transaksi. XAUUSD berisiko tinggi; gunakan akun demo untuk pengujian dan periksa spesifikasi kontrak broker.

Jalankan tes Node.js dengan `npm test` dan tes endpoint Flask dengan `python test\test_portfolio_api.py`.
