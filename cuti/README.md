# Pengajuan Cuti

Form pengajuan cuti karyawan (pengganti form ClickUp) yang tersambung langsung ke spreadsheet **Leave Tracker**.

- Halaman: https://lifeatsmartick.github.io/cuti/
- Akses: khusus akun Google @smartick.id (pakai `assets/auth.js`, sama dengan okr-2027)
- Backend: Google Apps Script (`apps-script.gs`) yang dipasang di spreadsheet Leave Tracker

## Cara kerja

1. Karyawan login dengan Google @smartick.id dan langsung dikenali lewat kolom **Email** di Annual Leave Budget.
   Kalau email belum ada, nama akun Google dicocokkan dengan kolom Name. Kalau tepat satu nama yang cocok, emailnya otomatis disimpan ke kolom Email.
   Karyawan hanya melihat saldo dan riwayat cutinya sendiri, dan hanya bisa mengajukan untuk dirinya sendiri.
   Email di `ADMIN_EMAILS` (Septi) bisa melihat saldo dan riwayat semua karyawan.
2. Pengajuan ditambahkan ke **Leave Tracker <tahun>** dengan status `Requested`. Detail lengkapnya (email, tanggal selesai, alasan, Lead, token, keputusan) dicatat di tab **Pengajuan Web**.
3. Lead diambil dari kolom **Lead** dan **Email Lead** di Annual Leave Budget. Lead menerima email dengan tombol **Setujui** dan **Tolak**.
   Tombol membuka `/cuti/approval/` untuk konfirmasi satu klik. Konfirmasi ini mencegah link tersetujui otomatis oleh pemindai email.
4. Keputusan Lead mengubah Status di Leave Tracker menjadi `Approved` atau `Rejected`, lalu karyawan menerima email hasilnya.
   Rumus Used Leaves memotong saldo Annual Leave yang `Approved`.
5. **Tanpa Lead** (kolom Lead kosong, contohnya CEO): cuti langsung `Approved` dan hanya ada email pemberitahuan. Penerimanya Email Lead orang itu, atau `NO_LEAD_NOTIFY` (Hadi, Barry, Septi) kalau Email Lead kosong.
   Kalau nama Lead terisi tapi Email Lead kosong, permintaan persetujuan dikirim ke `FALLBACK_APPROVERS` (Septi).
6. **Carry-over (SOP):** sisa cuti tahunan tahun lalu berlaku sampai 31 Maret.
   - Annual Leave yang jatuh 1 Jan–31 Mar memakai sisa tahun lalu dan dicatat di tab tahun lalu selama sisanya cukup.
   - Kalau sisanya ada tapi kurang, atau tanggalnya melewati 31 Maret, form meminta pengajuan dipecah.
   - Kalau sisanya habis, cuti dicatat di tab tahun berjalan.
   - Kalau tab tahun berjalan belum dibuat, misalnya `Leave Tracker 2027`, semua pengajuan masuk ke tab tahun terakhir yang ada.
7. Pengajuan Annual Leave ditolak otomatis kalau melebihi (sisa − yang masih menunggu persetujuan). HR tetap bisa mengubah Status langsung di sheet.

## Pemasangan (sekali saja, oleh pemilik spreadsheet)

1. Buka https://script.google.com, lalu pilih **New project**. Bisa juga lewat **Extensions → Apps Script** di spreadsheet Leave Tracker. `SHEET_ID` di kode sudah mengarah ke spreadsheet ini.
2. Ganti isi `Code.gs` dengan isi `apps-script.gs`, lalu simpan.
3. Buka **Project Settings**, lalu set Time zone ke `(GMT+07:00) Jakarta`.
4. Pilih **Deploy → New deployment**, lalu atur:
   - Type: **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**. Ini diperlukan agar halaman bisa memanggilnya. Setiap request tetap diverifikasi: hanya token Google @smartick.id yang diterima.
5. Izinkan akses yang diminta, lalu salin URL yang berakhiran `/exec`.
6. Tempel URL tersebut ke `const LEAVE_API = '…'` di `cuti/index.html`, lalu commit.

Kalau kode Apps Script diubah, pilih **Deploy → Manage deployments → Edit → New version** agar URL tetap sama.

## Opsional

- **CC ke HR:** isi `CC_EMAILS` di `apps-script.gs`, misalnya `'hr@smartick.id'`, lalu deploy versi baru.
- **Nama terkunci sesuai email:** tambahkan kolom berjudul `Email` di tab Annual Leave Budget.
  Jika email login cocok, nama terpilih otomatis dan tidak bisa diganti, jadi orang tidak bisa mengajukan atas nama orang lain.
- **Tahun baru:** buat tab `Annual Leave Budget 2027` dan `Leave Tracker 2027` dengan header yang sama. Form otomatis memakai tab sesuai tahun.
