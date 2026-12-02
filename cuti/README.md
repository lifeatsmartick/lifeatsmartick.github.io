# Pengajuan Cuti

Form pengajuan cuti karyawan (pengganti form ClickUp) yang tersambung langsung ke spreadsheet **Leave Tracker**.

- Halaman: https://lifeatsmartick.github.io/cuti/
- Akses: khusus akun Google @smartick.id (pakai `assets/auth.js`, sama dengan okr-2027)
- Backend: Google Apps Script (`apps-script.gs`) yang dipasang di spreadsheet Leave Tracker

## Cara kerja

1. Karyawan login, memilih nama, lalu melihat saldo dari tab **Annual Leave Budget <tahun>**:
   sisa cuti tahunan, yang sudah terpakai, yang masih menunggu persetujuan (Requested/In Review), dan yang masih bisa diajukan.
2. Pengajuan ditambahkan sebagai baris baru di **Leave Tracker <tahun>**: Date Requested, Date Leave, Name, Status = `Requested`, Duration, dan Types.
   Detail lengkapnya (email pengaju, tanggal selesai, alasan) dicatat di tab **Pengajuan Web**, yang dibuat otomatis.
3. HR/Lead mengubah Status menjadi `Approved` atau `Rejected` di spreadsheet. Rumus Used Leaves yang sudah ada otomatis memotong saldo.
   Hanya Annual Leave berstatus Approved yang memotong saldo.
4. Pengajuan Annual Leave ditolak otomatis kalau melebihi (sisa − yang masih menunggu persetujuan).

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

- **Email notifikasi ke HR:** isi `NOTIFY_EMAILS` di `apps-script.gs`, misalnya `'hr@smartick.id'`, lalu deploy versi baru.
- **Nama terkunci sesuai email:** tambahkan kolom berjudul `Email` di tab Annual Leave Budget.
  Jika email login cocok, nama terpilih otomatis dan tidak bisa diganti, jadi orang tidak bisa mengajukan atas nama orang lain.
- **Tahun baru:** buat tab `Annual Leave Budget 2027` dan `Leave Tracker 2027` dengan header yang sama. Form otomatis memakai tab sesuai tahun.
