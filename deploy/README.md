# Pindah ke IDCloudHost (hosting terproteksi)

Tujuan: isi situs **tidak bisa dibaca sama sekali** sebelum orang login dengan akun Google @smartick.id.
Ini beda dengan sekarang di GitHub Pages: di sana login hanya menutup tampilan, dan semua isi HTML
tetap bisa diunduh siapa saja.

```
Sekarang:  browser ──► GitHub Pages (publik) ──► semua file terkirim ──► login cuma menutup tampilan
Nanti:     browser ──► IDCloudHost ──► login Google diverifikasi di server ──► baru file dikirim
```

Cara edit konten tidak berubah: edit di GitHub, merge ke `main`, lalu GitHub Actions
(`.github/workflows/deploy-idcloudhost.yml`) meng-upload hasilnya ke server.
`deploy/build.sh` menyiapkan file. README dan kode Apps Script (`*.gs`) tidak ikut di-upload.

## Pilih varian sesuai paket IDCloudHost

| | Cloud VPS | Shared hosting (cPanel) |
|---|---|---|
| Gerbang login | nginx + oauth2-proxy (`deploy/vps/`) | `gate.php` + `.htaccess` (`deploy/cpanel/`) |
| File situs | `/var/www/smartick-site` | `~/smartick-site`, **di luar** `public_html` |
| Upload | rsync lewat SSH | rsync lewat SSH, atau FTPS kalau tidak ada SSH |

Kedua varian sudah diuji: tanpa login semua request diarahkan ke halaman login, path seperti `../`
ditolak, dan redirect setelah login hanya boleh ke halaman di situs ini.

---

## A. Shared hosting (cPanel)

1. **Subdomain.** Di cPanel → Domains, buat `life.smartick.id` (atau nama lain). Catat document root-nya,
   misalnya `~/life.smartick.id` atau `~/public_html`. Folder ini disebut `PUBLIC_PATH`.
2. **Folder isi situs.** Buat `~/smartick-site` (sejajar dengan document root, bukan di dalamnya).
   Kalau namanya lain, set environment `SMK_SITE_DIR` atau ubah `SITE_DIR` di `gate.php`.
3. **HTTPS.** cPanel → SSL/TLS Status → Run AutoSSL untuk subdomain itu.
4. **PHP.** Versi 7.4 atau lebih baru, dengan `allow_url_fopen` aktif (dipakai untuk memverifikasi login ke Google).
5. **Google login.** Lihat bagian C.
6. **GitHub Actions.** Lihat bagian D. Pakai `DEPLOY_METHOD = ssh` kalau paketnya punya akses SSH (Terminal di cPanel), kalau tidak `ftp`.

## B. Cloud VPS

1. Install: `apt install nginx certbot python3-certbot-nginx`, plus [oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/) (binary atau paket).
2. Buat folder situs: `mkdir -p /var/www/smartick-site`, dengan pemilik user deploy.
3. Salin `deploy/vps/nginx.conf` ke `/etc/nginx/sites-available/`, ganti nama domain, aktifkan, lalu jalankan `certbot --nginx -d life.smartick.id`.
4. Salin `deploy/vps/oauth2-proxy.cfg` ke `/etc/oauth2-proxy.cfg`. Client ID, client secret, dan cookie secret
   diisi lewat environment (lihat komentar di file), **jangan** ditulis di repo.
5. Jalankan oauth2-proxy sebagai service systemd: `oauth2-proxy --config /etc/oauth2-proxy.cfg`.
6. Kosongkan `DEPLOY_PUBLIC_PATH` di GitHub (VPS tidak memakai `gate.php`).

## C. Google login (dua-duanya)

Di Google Cloud Console → APIs & Services → Credentials, buka OAuth client
`664611921919-urkvj5d2hn1bagrm3mbt9qpdt1pkm6gc` (yang dipakai `assets/auth.js`):

- **Authorized JavaScript origins:** tambahkan `https://life.smartick.id`.
- **Authorized redirect URIs:** tambahkan `https://life.smartick.id/__auth/login` (cPanel). Untuk VPS,
  buat client terpisah untuk oauth2-proxy dengan redirect `https://life.smartick.id/oauth2/callback`.

Halaman di dalam situs tetap memakai `assets/auth.js` untuk mendapat token yang dikirim ke Apps Script.
Karena akun Google-nya sama, login kedua biasanya berjalan otomatis tanpa klik.

## D. GitHub Actions

Settings → Secrets and variables → Actions.

| Nama | Jenis | Isi |
|---|---|---|
| `DEPLOY_METHOD` | Variable | `ssh` atau `ftp`. **Kosong = workflow tidak jalan** |
| `DEPLOY_SITE_PATH` | Variable | Folder isi situs, mis. `/home/USER/smartick-site` |
| `DEPLOY_PUBLIC_PATH` | Variable | cPanel: document root subdomain. VPS: kosongkan |
| `DEPLOY_PORT` | Variable | Port SSH, default 22 |
| `DEPLOY_HOST` | Secret | Hostname server |
| `DEPLOY_USER` | Secret | User SSH/FTP |
| `DEPLOY_SSH_KEY` | Secret | Private key khusus deploy (buat baru, jangan pakai key pribadi) |
| `DEPLOY_KNOWN_HOSTS` | Secret | Hasil `ssh-keyscan -p PORT HOST` |
| `DEPLOY_FTP_PASSWORD` | Secret | Hanya untuk `ftp`. Pakai akun FTP yang dibatasi ke dua folder di atas |

Setelah diisi: Actions → Deploy ke IDCloudHost → **Run workflow** untuk deploy pertama.

## E. Setelah situs baru jalan

1. **Cek:** buka situs di jendela incognito. Harus langsung ke halaman login, dan `https://life.smartick.id/styles.css` juga harus minta login.
2. **Ganti alamat di Apps Script:** `SITE` di `cuti/apps-script.gs` (link persetujuan di email Lead), lalu Deploy → New version.
   Teks bantuan di `laporan-sekolah/apps-script.gs` juga menyebut alamat lama.
3. **Matikan GitHub Pages:** Settings → Pages → Unpublish.
4. **Jadikan repo private:** Settings → General → Danger Zone → Change visibility. Di akun gratis tetap bisa,
   karena hosting-nya tidak lagi di GitHub Pages.
5. **Beri tahu tim** alamat barunya. `lifeatsmartick.github.io` akan berhenti bekerja setelah langkah 3.
