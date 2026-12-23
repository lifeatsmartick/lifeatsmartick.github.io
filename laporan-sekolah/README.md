# Generator Laporan Sekolah

Membuat laporan penggunaan Smartick untuk klien sekolah (seperti laporan triwulan YBKI atau laporan tahunan Alkhairiyah), plus tabel capaian per murid.

- Halaman: https://lifeatsmartick.github.io/laporan-sekolah/
- Akses: khusus akun Google @smartick.id (pakai `assets/auth.js`, sama dengan laporan-progres)
- Data murid diolah di browser pengguna. Hasil query hanya dikirim dari Apps Script ke browser yang sudah login, dan tidak ada data murid yang disimpan di repo ini.

## Alur

1. **Scope & SQL**: pilih subset murid (sekolah/tutor, tag beasiswa, atau minimal jumlah sesi). Tiga query SQL (`student_list`, `units_overcome`, `monthly_session_count`) dibuat otomatis.
2. **Data**: klik **Run queries now** untuk menarik data langsung dari database Smartick lewat Apps Script. Bisa juga upload hasil query (CSV/XLSX) atau workbook `SKS_*.xlsx` yang sudah ada.
   Section dan level tiap unit diambil dari sheet **Kurikulum Smartick** (tab *Complete Units*).
3. **Kualitatif** (opsional): testimoni, lini masa, tema guru/murid, dampak, dan rekomendasi.
   Ekspor respons **Google Form** (survei/refleksi orang tua) bisa langsung di-upload. Pertanyaan pilihan dihitung persentasenya. Jawaban terbuka dikelompokkan per tema dengan kata kunci, dan kutipan dipilih dengan nama anak disamarkan. Hasilnya mengisi kolom kualitatif.
   Hanya sheet respons (yang punya kolom Timestamp) yang dibaca. Semua diolah di browser.
4. **Report**:
   - pratinjau slide, lalu unduh laporan sebagai `.pptx` atau `.pdf` dan tabel murid sebagai `.xlsx`. **Download all** mengemas laporan .pptx + tabel, laporan .pdf + tabel, atau ketiganya dalam satu `.zip`. PDF digambar di browser dari slide yang sama dengan .pptx (vektor, font Raleway dan Open Sans tertanam), jadi editan teks di pratinjau ikut masuk ke kedua file;
   - Kalau tidak ada TEST_ENTRADA yang memenuhi definisi level, level awal = level tertinggi yang sudah tercapai menurut definisi di akhir jendela asesmen (`--entry-days`, default 7 hari pertama; sumber "Awal program"). Dengan begitu unit dari asesmen penempatan dan unit awal di hari pertama tidak terhitung sebagai kenaikan level. Isian opsional "Target sesi per minggu" membandingkan kerajinan murid dengan ekspektasi program. Yang dihitung sebagai "sesi" hanya sesi harian (`sesion.tipo = 'NORMAL'`, maksimal satu per hari). Tes, tutorial, latihan study plan, dan aktivitas virtual world tidak ikut dihitung. Script property opsional `SESSION_TYPES` bisa mengubahnya, misalnya `NORMAL,TUTORIAL`, atau `*` untuk semua tipe. Sesi PRACTICE, TUTORIAL, dan EXAMEN ditampilkan di kolom terpisah pada tabel murid. Unit yang langsung diberikan oleh asesmen penempatan juga dipisah (kolom "Unit dari Asesmen Penempatan" dan "Unit lewat Sesi"), dan angka "unit per minggu" hanya menghitung unit lewat sesi. "Periode data" (opsional) membatasi sesi, jam, unit, dan grafik bulanan pada rentang tanggal. Untuk murid yang sudah aktif sebelum periode, level awal diambil dari TEST_ENTRADA di awal periode kalau ada. Kalau tidak ada, dipakai level yang sudah mereka capai (menurut definisi level) per tanggal awal periode, dengan Sumber Level Awal = "Awal periode". Secara default hanya murid dengan kontrak sekolah aktif yang ikut, yaitu yang terhubung lewat `alumno_contrato_colegio` ke `contrato_colegio` yang masih berjalan pada tanggal "Data cutoff" di detail laporan (sudah mulai, belum berakhir, dan belum dibatalkan per tanggal itu; kalau kosong, dipakai tanggal hari ini). Murid yang dikecualikan ditampilkan di panel progres. Script property opsional `CONTRACT_STATES` (misalnya `ACTIVO`) membatasi `contrato_colegio.estado`. Hasil query terakhir disimpan di browser untuk tab yang sama: reload halaman atau klik "Tarik data" dengan filter yang sama memakai data itu lagi tanpa query ulang. Klik "Tarik ulang" untuk data terbaru. Data tersimpan dihapus paling lambat 12 jam setelah ditarik. Chart dibuat ulang dari data dengan gaya chart Google Sheets di deck asli (sesi per bulan untuk seluruh periode data; distribusi jumlah sesi selesai di atas dan unit yang dikuasai di bawah). File .pptx yang diunduh memakai desain baru sesuai Smartick Indonesia Design System: Raleway dan Open Sans, empat warna utama, kartu putih, logo resmi, serta karakter dan maskot Smartick. File ini tidak menyalin deck lama. Fitur Google Slides + Sheet dari deck asli sudah dihapus dari halaman.

Level dihitung dengan aturan v2 yang sama dengan `generate_learning_progression_v2.py` dan `generate_student_table_v2.py`. Hasilnya sudah dicek sama dengan kedua skrip tersebut.

## Backend (Apps Script)

`apps-script.gs` adalah salinan kode Apps Script-nya. Polanya sama dengan `/cuti/`: halaman mengirim token login Google, lalu Apps Script memverifikasi token ke Google (khusus @smartick.id) sebelum menjalankan apa pun.

Halaman hanya memakai Apps Script untuk menarik data (`getSetup`, `getCatalog`, `queryStudents`, `queryBatch`). File `templates.gs` (aturan deck Google Slides lama) tidak dipakai lagi dan boleh dihapus dari project Apps Script; isinya mengutip nama murid, jadi jangan pernah disimpan di repo publik ini.

### Pemasangan

1. Di project Apps Script, isi `Code.gs` dengan `apps-script.gs`, lalu atur `appsscript.json`.
2. Isi Script properties:

   | Property | Isi |
   |---|---|
   | `DB_URL` | `jdbc:google:mysql://PROJECT:REGION:INSTANCE/smartick` (Cloud SQL) |
   | `DB_USER`, `DB_PASS` | user MySQL read-only |
   | `UNIT_CATALOG_SHEET_ID` | ID sheet Kurikulum Smartick |
   | `ALLOWED_EMAILS` | **wajib**: email yang boleh menarik data murid, dipisah koma. Tanpa ini tidak ada yang bisa menjalankan query |
   | `ALLOWED_GROUPS` | opsional: alamat Google Group yang anggotanya boleh menarik data murid, dipisah koma |

3. Pilih **Deploy → Manage deployments → Edit**, lalu atur:
   - Execute as: **Me**
   - Who has access: **Anyone**. Diperlukan agar halaman bisa memanggilnya. Setiap request tetap diverifikasi: hanya token Google @smartick.id yang diterima.
   - Version: **New version**

   URL `/exec` tetap sama.
4. URL itu ada di `window.SMK_REPORT_API` di `index.html`.

Keamanan:
- Setiap request diverifikasi tokennya (khusus @smartick.id).
- Hanya 4 aksi yang bisa dipanggil: `getSetup`, `getCatalog`, `queryStudents`, `queryBatch`. Aksi lama untuk Google Slides/Sheet sudah ditutup.
- Query data murid hanya untuk akun di `ALLOWED_EMAILS` / `ALLOWED_GROUPS`, bukan semua akun @smartick.id.
- Setiap query dicatat (siapa dan filter apa) di **Executions** Apps Script. Error database tidak dikirim ke browser, hanya ke log.
- User MySQL harus read-only dan sebaiknya hanya diberi `SELECT` pada tabel yang dipakai: `alumno`, `curriculo`, `tutor`, `alumno_clase`, `clase`, `asociacion_etiqueta`, `etiqueta`, `sesion`, `curriculo_unidad`, `alumno_contrato_colegio`, `contrato_colegio`, plus tabel di `UNIT_JOIN` kalau dipakai.

Kalau kode Apps Script diubah, pilih **Deploy → Manage deployments → Edit → New version** agar URL tetap sama.

Diakses dari homepage lewat menu **Tools → Laporan Sekolah** di sidebar.
