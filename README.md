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
- Screener momentum yang mengurutkan saham dengan perubahan harian positif; ini bukan rekomendasi beli.
- Profil, grafik histori penutupan, SMA 20/50, RSI 14, MACD, dan estimasi volatilitas tahunan.
- Ringkasan teknikal berbasis aturan untuk membantu membaca indikator.
- Pembaruan quote otomatis setiap 60 detik dan manual melalui tombol refresh.

## Data dan batasan

Ketersediaan, cakupan saham, latensi, timestamp, dan hak akses quote bergantung pada paket serta feed GoAPI. Aplikasi menampilkan jumlah emiten dan quote yang benar-benar diterima; cakupan 963 saham tidak diasumsikan sebelum dikonfirmasi oleh respons API. Waktu penerimaan respons bukan jaminan bahwa harga bersifat real-time di sisi penyedia. Data historis harus tersedia dari endpoint GoAPI untuk analisis indikator.

Screener menggunakan perubahan harian yang dikembalikan feed, sementara analisa detail menghitung indikator dari histori harian yang diberikan API. Ringkasan bersifat edukatif, bukan saran investasi atau jaminan hasil.
