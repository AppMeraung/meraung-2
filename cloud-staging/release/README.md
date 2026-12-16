# Semakan Firebase dan Cloudflare sebelum penerbitan

Dari folder ini, gunakan Node.js 24 atau lebih baharu dan Wrangler 4. Pasang kebergantungan projek seperti dalam [panduan aplikasi](../README.md). Jalankan `npm ci --prefix web --ignore-scripts` untuk pemasang aset web.

Jalankan `node verify.mjs`. Ia menjalankan ujian setempat dan membina Worker dengan `--dry-run`, alamat .invalid dan data contoh. Semakan ini tidak membuat akaun, mengaktifkan bil atau menerbitkan kod. Ia tidak membuktikan penerimaan notifikasi di peranti.

## Sambungan persekitaran

- `node config.mjs` membaca pemboleh ubah persekitaran dan menulis wrangler.generated.json yang diabaikan Git. Gunakan FIREBASE_PROJECT_ID, SITE_URL (origin HTTPS tanpa laluan), WORKER_NAME, DB_NAME, DB_ID, FILES_BUCKET dan LIMIT_NAMESPACE. Setiap aplikasi memerlukan sumber dan ruang hadnya sendiri.
- DB merujuk kepada D1 dengan [skema aplikasi](../accounts.sql). FILES merujuk kepada R2 persendirian. Konfigurasi semakan tidak memperuntukkan mana-mana sumber awan. Untuk pembangunan, kekalkan wrangler.local.jsonc dan storan setempat.
- FIREBASE_WEB_API_KEY ialah tetapan pelayan. FCM_SERVICE_ACCOUNT ialah rahsia JSON akaun perkhidmatan Firebase projek yang sama, khusus untuk penghantaran FCM. Jangan simpan kedua-duanya dalam kod, log atau fail konfigurasi awam.
- PUSH_MODE menggunakan off secara lalai. Mod validate meminta pengesahan tanpa penghantaran sekiranya pelayan telah disediakan. Mod send memerlukan kelulusan dan pengujian berasingan. Ujian setempat menggunakan pengganti rangkaian. PUSH_QUEUE_NAME diperlukan apabila mod validate atau send dipilih.

Akses Command Center perlu UID dan e-mel pengguna yang dibenarkan di D1. Data demo dimatikan untuk HTTPS. Sambungan metrik memerlukan pembekal data berasingan bagi setiap projek.

## Aset web

Jalankan `node web/build.mjs` selepas menjana konfigurasi berasingan untuk membina .site. Tetapkan PAGES_PROJECT untuk menghasilkan .pages bersama wrangler.pages.json. Pages menggunakan pengikatan perkhidmatan API kepada Worker dengan SITE_URL yang sama. Tiada rahsia pada Pages. Kandungan simulasi pembayaran tidak disertakan.

Notifikasi web menggunakan PUBLIC_FIREBASE_API_KEY, PUBLIC_FIREBASE_APP_ID, PUBLIC_FIREBASE_SENDER_ID dan PUBLIC_VAPID_KEY untuk projek yang sepadan. Hanya nilai web awam dibenarkan. Kebenaran diminta apabila pengguna memilih fungsi itu. Log keluar atau tamat sesi menghentikan penghantaran untuk sesi berkenaan.
