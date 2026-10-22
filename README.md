# AnalisaInvest

Aplikasi web Node.js untuk memantau saham Indonesia dan menganalisis indikator teknikal dari feed GoAPI.

## Menjalankan

Gunakan Node.js 20 atau lebih baru. Dari folder proyek, jalankan:

```powershell
$env:GOAPI_KEY = "API_KEY_ANDA"
npm run dev
```

Buka `http://127.0.0.1:8000`. Tidak memerlukan Python, Java, atau dependensi npm tambahan. API key hanya digunakan server dan tidak dikirim ke browser. Server mengikat ke localhost secara default.

## Fitur

- Direktori emiten dan quote yang disediakan GoAPI, dengan pencarian berdasarkan kode/nama.
- Delapan preset screener yang dapat diedit: Open Low, Silent Runner, BSJP, BPJS, To The Moon, Swing, Scalping, dan Saham Hindari.
- Mesin screener mendukung mode ALL/MIN_MATCH, rule pembanding berpengali, hasil nyaris lolos, dan watchlist browser.
- Rule yang datanya tidak diberikan GoAPI dinonaktifkan dan ditandai; aturan default merupakan titik awal yang dapat disesuaikan, bukan aturan resmi penyedia.
- Profil, grafik histori penutupan, SMA 20/50, RSI 14, MACD, dan estimasi volatilitas tahunan.
- Ringkasan teknikal berbasis aturan untuk membantu membaca indikator.
- Pembaruan quote otomatis setiap 60 detik dan manual melalui tombol refresh.

## Data dan batasan

Ketersediaan, cakupan saham, latensi, timestamp, dan hak akses quote bergantung pada paket serta feed GoAPI. Aplikasi menampilkan jumlah emiten dan quote yang benar-benar diterima; cakupan 963 saham tidak diasumsikan sebelum dikonfirmasi oleh respons API. Waktu penerimaan respons bukan jaminan bahwa harga bersifat real-time di sisi penyedia. Data historis harus tersedia dari endpoint GoAPI untuk analisis indikator.

Screener hanya memakai field indikator yang benar-benar dikembalikan feed. Field fundamental, arus asing/bandar, OHLC, moving average, maupun indikator lain dapat tidak tersedia pada quote GoAPI; rule terkait dinonaktifkan dan aplikasi memberi peringatan. Preset screener adalah konfigurasi awal yang dapat diedit, bukan formula resmi atau saran investasi. Hasil screening terakhir per preset disimpan di penyimpanan browser.

Jalankan pengujian mesin screener dengan `npm test`.
