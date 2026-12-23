# Life at Smartick Indonesia

Portal internal Smartick Indonesia: SOP People & Ops dan Finance, link kerja sehari-hari, dan tools tim.
Khusus akun Google @smartick.id.

## Isi repo

| Path | Isi |
|---|---|
| `index.html` | Halaman utama: beranda dan semua halaman SOP (satu file, pindah halaman lewat `#cuti`, `#payroll`, dst.) |
| `styles.css` | Gaya halaman utama (Smartick Indonesia Design System) |
| `assets/app.js` | Perilaku halaman utama: routing, sidebar, pencarian isi SOP, login |
| `assets/links.js` | **Semua link eksternal** (Google Sheets, Monit, ClickUp, Privy, dll.). Ganti link di sini saja |
| `assets/auth.js` | Login Google, dipakai semua halaman |
| `cuti/`, `okr-2027/`, `laporan-progres/`, `laporan-sekolah/` | Tools, masing-masing dengan README sendiri |
| `deploy/` | Konfigurasi hosting terproteksi di IDCloudHost (lihat `deploy/README.md`) |
| `*.gs` | Salinan kode Google Apps Script (backend). Harus di-deploy manual di Apps Script |

## Mengedit konten

- **Teks SOP:** cari bagiannya di `index.html` (tiap halaman diawali komentar `═══ NAMA ═══`).
- **Link:** ubah URL di `assets/links.js`. Di HTML, link ditulis `<a href="#link" data-link="nama">`.
- **Kartu di beranda:** tambahkan kata kunci pencarian di atribut `data-keywords`. Pencarian juga membaca seluruh isi SOP.
- **Halaman SOP baru:** tambahkan `<section class="page" id="page-NAMA" data-title="Judul">`, satu `nav-item` di sidebar, dan satu kartu di beranda.

## Keamanan

Login Google di browser hanya menutup tampilan. Selama situs ini di GitHub Pages dan repo-nya publik,
semua isi HTML bisa dibaca siapa saja. Data yang benar-benar dilindungi hanya yang diambil lewat
Apps Script, karena Apps Script memverifikasi token login ke Google.

Jangan simpan di repo ini: password, API key, data karyawan atau murid, atau link Google Sheets yang
di-share "Anyone with the link". Rencana pindah ke hosting terproteksi ada di `deploy/README.md`.
