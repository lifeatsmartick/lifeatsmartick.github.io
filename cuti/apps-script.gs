/**
 * Backend Pengajuan Cuti — lifeatsmartick.github.io/cuti/
 * Sumber: repo lifeatsmartick.github.io, file cuti/apps-script.gs
 *
 * Deploy → Web app: Execute as Me · Who has access: Anyone.
 * Kalau kode diubah: Deploy → Manage deployments → Edit → Version: New version
 * (URL /exec tetap sama).
 *
 * Alur:
 *  1. Karyawan login @smartick.id di /cuti/ dan mengajukan cuti.
 *  2. Baris baru masuk ke "Leave Tracker <tahun>" (status Requested) dan
 *     detailnya ke tab "Pengajuan Web".
 *  3. Lead (kolom "Lead" + "Email Lead" di "Annual Leave Budget <tahun>")
 *     menerima email dengan tombol Setujui / Tolak → halaman /cuti/approval/.
 *  4. Keputusan Lead mengubah Status di Leave Tracker menjadi Approved/Rejected,
 *     dan karyawan menerima email hasilnya.
 *  Karyawan tanpa Lead (kolom Lead kosong, mis. CEO): status langsung Approved
 *  dan "Email Lead" hanya menerima email pemberitahuan.
 *
 * Keamanan: pengajuan memverifikasi ID token Google (@smartick.id).
 * Keputusan Lead memakai token acak per pengajuan yang hanya dikirim ke email Lead.
 */

var SHEET_ID = '1LbjGs7dCP97Oa0ymLx71f4y0rL-DX7zssE8TOGp7-Yk'; // spreadsheet Leave Tracker
var CLIENT_ID = '664611921919-urkvj5d2hn1bagrm3mbt9qpdt1pkm6gc.apps.googleusercontent.com';
var DOMAIN = 'smartick.id';
var TZ = 'Asia/Jakarta';
var SITE = 'https://lifeatsmartick.github.io/cuti/';
var LOG_SHEET = 'Pengajuan Web';
// Approver cadangan kalau karyawan punya nama Lead tapi Email Lead kosong.
var FALLBACK_APPROVERS = 'septi.kurnia@smartick.id';
// Karyawan tanpa Lead (mis. CEO): cuti langsung Approved, email pemberitahuan ke Email Lead-nya,
// atau ke daftar ini kalau Email Lead kosong.
var NO_LEAD_NOTIFY = 'hadi.saloko@smartick.id, barry.cavin@smartick.id, septi.kurnia@smartick.id';
// Opsional: email yang ikut dikabari (CC) setiap ada pengajuan baru, pisahkan dengan koma.
var CC_EMAILS = '';
var SENDER_NAME = 'Life at Smartick';
// Bisa melihat saldo & riwayat semua karyawan di /cuti/ (pisahkan dengan koma).
var ADMIN_EMAILS = 'septi.kurnia@smartick.id';

var TYPES = ['Annual Leave', 'Sick Leave', 'Menstrual Leave', 'Wedding Leave',
             'Maternal/Miscarriage Leave', 'Urgent Matter Leave'];
var ANNUAL = 'Annual Leave';
var PENDING = ['Requested', 'In Review'];
var LOG_HEAD = ['Dikirim', 'ID', 'Email', 'Nama', 'Jenis Cuti', 'Mulai', 'Selesai', 'Hari', 'Alasan', 'Baris Tracker',
                'Lead', 'Email Lead', 'Status', 'Token', 'Diputuskan', 'Catatan Lead'];

// Semua aksi juga bisa lewat GET: di sebagian browser HP (mis. browser bawaan Gmail) POST ke
// Apps Script dialihkan dulu dan berubah jadi GET tanpa isi, sehingga perintahnya hilang.
function doGet(e) {
  var p = e.parameter || {};
  BAL_CACHE_ = {};
  return respond_(function () {
    if (p.action === 'decide') return decide_(p.id, p.t, p.decision, p.note);
    if (p.review) return review_(p.review, p.t);
    if (p.action === 'submit') {
      var body = JSON.parse(p.payload || '{}');
      return submit_(body, verify_(body.token));
    }
    var user = verify_(p.token);
    return loadData_(resolveYear_(Number(p.year) || currentYear_()), user);
  });
}

function doPost(e) {
  BAL_CACHE_ = {};
  return respond_(function () {
    var body = JSON.parse((e.postData && e.postData.contents) || '{}');
    if (body.action === 'decide') return decide_(body.id, body.t, body.decision, body.note);
    var user = verify_(body.token);
    if (body.action === 'submit') return submit_(body, user);
    if (body.action === 'adminFixes') {
      if (!isAdmin_(user.email)) throw new Error('Khusus admin.');
      return oneTimeFixes();
    }
    throw new Error('Aksi tidak dikenal.');
  });
}

/* ---------- data ---------- */

function loadData_(year, user) {
  var budget = budgetSheet_(year);
  var emp = readEmployees_(budget, year);
  var track = readTracker_(trackerSheet_(year));
  var mine = identify_(budget, emp, user);
  var admin = isAdmin_(user.email);
  if (!admin) {
    emp = mine ? [mine] : [];
    track = track.filter(function (r) { return mine && same_(r.name, mine.name); });
  }
  emp.forEach(function (p) {
    p.pending = 0;
    track.forEach(function (r) {
      if (same_(r.name, p.name) && r.type === ANNUAL && PENDING.indexOf(r.status) > -1) p.pending += r.days;
    });
  });
  return {
    year: year,
    years: tabYears_(),
    admin: admin,
    types: TYPES,
    employees: emp.map(function (p) {
      var bal = {};
      [year - 1, year + 1].forEach(function (y) { var b = balance_(y, p.name); if (b) bal[y] = b; });
      bal[year] = { available: p.available, used: p.used, pending: p.pending };
      return { name: p.name, division: p.division, available: p.available, used: p.used, pending: p.pending,
               lead: p.lead, notifyOnly: isNotifyOnly_(p), balances: bal };
    }),
    me: mine ? mine.name : '',
    history: (function () {
      // alasan dari tab Pengajuan Web; karyawan biasa hanya menerima riwayatnya sendiri (track sudah difilter di atas)
      var why = reasons_();
      return track.map(function (r) {
        return { requested: r.requested, start: r.start, name: r.name, status: r.status, days: r.days, type: r.type,
                 reason: r.reason || why[reasonKey_(r.name, r.start, r.type)] || '' };
      });
    })()
  };
}

function submit_(b, user) {
  var type = String(b.type || '');
  if (TYPES.indexOf(type) < 0) throw new Error('Jenis cuti tidak valid.');
  var start = parseIso_(b.start), end = parseIso_(b.end);
  if (!start || !end) throw new Error('Tanggal belum lengkap.');
  if (end < start) throw new Error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
  var days = Math.round(Number(b.days) * 2) / 2;
  var maxDays = Math.round((end - start) / 864e5) + 1;
  if (!(days >= 0.5) || days > maxDays) throw new Error('Jumlah hari cuti tidak valid.');
  var reason = String(b.reason || '').slice(0, 1000);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var req;
  try {
    // Kenali karyawan dari tab tahun berjalan, lalu tentukan tab tahun mana yang dipakai.
    var idYear = resolveYear_(currentYear_());
    var idBudget = budgetSheet_(idYear);
    var me = identify_(idBudget, readEmployees_(idBudget, idYear), user);
    if (!me) throw new Error('Akun ' + user.email + ' belum terhubung ke nama karyawan di Annual Leave Budget ' + idYear + '. Hubungi HR (Septi).');
    var plan = plan_(me.name, type, start, end, days);
    var year = plan.year;
    var budget = budgetSheet_(year);
    var p = null;
    readEmployees_(budget, year).forEach(function (x) { if (same_(x.name, me.name)) p = x; });
    if (!p) throw new Error('Nama "' + me.name + '" tidak ada di Annual Leave Budget ' + year + '. Hubungi HR (Septi).');
    var track = readTracker_(trackerSheet_(year));
    var pending = 0;
    track.forEach(function (r) {
      if (same_(r.name, p.name) && r.type === ANNUAL && PENDING.indexOf(r.status) > -1) pending += r.days;
    });
    if (type === ANNUAL && days > p.available - pending) {
      throw new Error('Saldo cuti tahunan ' + year + ' tidak cukup: sisa ' + p.available + ' hari' +
        (pending ? ', ' + pending + ' hari sedang menunggu persetujuan' : '') +
        '. Hubungi HR untuk unpaid leave.');
    }

    var notifyOnly = isNotifyOnly_(p);
    var approvers = p.leadEmails.length ? p.leadEmails : splitEmails_(notifyOnly ? NO_LEAD_NOTIFY : FALLBACK_APPROVERS);
    var status = notifyOnly ? 'Approved' : 'Requested';

    var sh = trackerSheet_(year);
    var col = headerMap_(sh);
    var width = sh.getLastColumn();
    var row = [];
    for (var i = 0; i < width; i++) row.push('');
    put_(row, col, 'date requested', dateOnly_(new Date()));
    put_(row, col, 'date leave', start);
    put_(row, col, 'name', p.name);
    put_(row, col, 'status', status);
    put_(row, col, 'duration', days);
    put_(row, col, 'types', type);
    var at = lastDataRow_(sh, col.name) + 1;
    sh.getRange(at, 1, 1, width).setValues([row]);

    req = {
      id: Utilities.getUuid().slice(0, 8).toUpperCase(),
      token: Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''),
      email: user.email, name: p.name, type: type, start: start, end: end, days: days, reason: reason,
      year: year, row: at, lead: p.lead, approvers: approvers, status: status,
      available: p.available, pending: pending, carry: plan.carry
    };
    var log = logSheet_();
    log.appendRow([new Date(), req.id, req.email, req.name, type, start, end, days, reason,
      'Leave Tracker ' + year + ' baris ' + at, p.lead || '(tanpa Lead)', approvers.join(', '),
      notifyOnly ? 'Approved (pemberitahuan)' : 'Requested', notifyOnly ? '' : req.token,
      notifyOnly ? new Date() : '', '']);
  } finally {
    lock.releaseLock();
  }

  var mailed = true;
  try {
    if (req.status === 'Approved') mailNotify_(req); else mailApproval_(req);
  } catch (err) {
    mailed = false;
    console.error('Email gagal untuk ' + req.id + ': ' + err);
  }
  return { id: req.id, row: req.row, name: req.name, status: req.status, trackerYear: req.year, carry: !!req.carry,
           mode: req.status === 'Approved' ? 'notify' : 'approval', lead: req.lead, mailed: mailed };
}

/* ---------- approval ---------- */

function review_(id, token) {
  var rec = findRequest_(id, token);
  var r = rec.req;
  var emp = null;
  try {
    readEmployees_(budgetSheet_(r.year), r.year).forEach(function (x) { if (same_(x.name, r.name)) emp = x; });
  } catch (e) { /* tab tahun tidak ada */ }
  var status = r.status;
  var tr = locateTrackerRow_(r);
  if (tr && tr.status && tr.status !== status && PENDING.indexOf(tr.status) < 0) status = tr.status;
  return {
    id: r.id, name: r.name, email: r.email, type: r.type, start: iso_(r.start), end: iso_(r.end), days: r.days,
    reason: r.reason, submitted: r.submitted instanceof Date ? Utilities.formatDate(r.submitted, TZ, 'yyyy-MM-dd HH:mm') : String(r.submitted || ''), lead: r.lead,
    status: status, decided: r.decided ? Utilities.formatDate(r.decided, TZ, 'yyyy-MM-dd HH:mm') : '', note: r.note,
    available: emp ? emp.available : null, used: emp ? emp.used : null
  };
}

function decide_(id, token, decision, note) {
  if (decision !== 'approve' && decision !== 'reject') throw new Error('Keputusan tidak valid.');
  note = String(note || '').slice(0, 500);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var r, status;
  try {
    var rec = findRequest_(id, token);
    r = rec.req;
    if (PENDING.indexOf(r.status) < 0) {
      throw new Error('Pengajuan ini sudah diputuskan: ' + r.status + (r.decided ? ' (' + fmt_(r.decided) + ' ' + Utilities.formatDate(r.decided, TZ, 'HH:mm') + ')' : '') + '.');
    }
    var tr = locateTrackerRow_(r);
    if (!tr) throw new Error('Baris pengajuan di Leave Tracker ' + r.year + ' tidak ditemukan. Mungkin sudah diubah atau dihapus HR.');
    if (PENDING.indexOf(tr.status) < 0) {
      rec.sheet.getRange(rec.row, rec.col.status + 1).setValue(tr.status);
      throw new Error('Status di Leave Tracker sudah diubah menjadi ' + tr.status + ' oleh HR.');
    }
    status = decision === 'approve' ? 'Approved' : 'Rejected';
    if (status === 'Approved' && r.type === ANNUAL) {
      var emp = null;
      readEmployees_(budgetSheet_(r.year), r.year).forEach(function (x) { if (same_(x.name, r.name)) emp = x; });
      if (emp && r.days > emp.available) {
        throw new Error('Saldo cuti tahunan ' + r.name + ' tinggal ' + emp.available + ' hari, kurang dari ' + r.days + ' hari yang diajukan. Hubungi HR.');
      }
    }
    tr.sheet.getRange(tr.row, tr.statusCol + 1).setValue(status);
    var now = new Date();
    rec.sheet.getRange(rec.row, rec.col.status + 1).setValue(status);
    rec.sheet.getRange(rec.row, rec.col.decided + 1).setValue(now);
    rec.sheet.getRange(rec.row, rec.col.note + 1).setValue(note);
    r.status = status; r.decided = now; r.note = note;
  } finally {
    lock.releaseLock();
  }
  try { mailResult_(r); } catch (err) { console.error('Email hasil gagal untuk ' + r.id + ': ' + err); }
  return { id: r.id, status: status, name: r.name };
}

function findRequest_(id, token) {
  id = String(id || '').trim().toUpperCase();
  token = String(token || '').trim();
  if (!id || token.length < 32) throw new Error('Link persetujuan tidak valid.');
  var sh = logSheet_();
  var col = logCols_(sh);
  var n = sh.getLastRow();
  if (n < 2) throw new Error('Pengajuan tidak ditemukan.');
  var v = sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues();
  for (var i = 0; i < v.length; i++) {
    if (String(v[i][col.id]).toUpperCase() !== id) continue;
    if (!safeEq_(String(v[i][col.token]), token)) throw new Error('Link persetujuan tidak valid.');
    var m = /(\d{4}) baris (\d+)/.exec(String(v[i][col.trackerRow]));
    var start = v[i][col.start] instanceof Date ? v[i][col.start] : parseIso_(v[i][col.start]);
    return {
      sheet: sh, row: i + 2, col: col,
      req: {
        id: id, submitted: v[i][col.submitted], email: String(v[i][col.email]), name: String(v[i][col.name]),
        type: String(v[i][col.type]), start: start, end: v[i][col.end], days: num_(v[i][col.days]),
        reason: String(v[i][col.reason]), year: m ? Number(m[1]) : start.getFullYear(), row: m ? Number(m[2]) : 0,
        lead: String(v[i][col.lead]), status: String(v[i][col.status] || 'Requested'),
        decided: v[i][col.decided] instanceof Date ? v[i][col.decided] : null, note: String(v[i][col.note] || '')
      }
    };
  }
  throw new Error('Pengajuan tidak ditemukan.');
}

// Cari baris tracker: pakai nomor baris yang tercatat, kalau sudah bergeser cari berdasarkan nama+tanggal+durasi+jenis.
function locateTrackerRow_(r) {
  var sh;
  try { sh = trackerSheet_(r.year); } catch (e) { return null; }
  var col = headerMap_(sh);
  var n = sh.getLastRow();
  if (n < 2) return null;
  var v = sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues();
  var want = iso_(r.start);
  function match(x) {
    return same_(x[col.name], r.name) && iso_(x[col.leave]) === want &&
      num_(x[col.duration]) === r.days && String(x[col.types]).trim() === r.type;
  }
  var cand = [];
  if (r.row >= 2 && r.row - 2 < v.length && match(v[r.row - 2])) cand.push(r.row);
  for (var i = v.length - 1; i >= 0 && !cand.length; i--) {
    if (match(v[i]) && PENDING.indexOf(String(v[i][col.status]).trim()) > -1) cand.push(i + 2);
  }
  for (var j = v.length - 1; j >= 0 && !cand.length; j--) if (match(v[j])) cand.push(j + 2);
  if (!cand.length) return null;
  var rowNo = cand[0];
  return { sheet: sh, row: rowNo, statusCol: col.status, status: String(v[rowNo - 2][col.status]).trim() };
}

/* ---------- email ---------- */

function send_(o) {
  if (!o.cc) delete o.cc;
  MailApp.sendEmail(o);
}

function mailApproval_(r) {
  var base = SITE + 'approval/?id=' + r.id + '&t=' + r.token;
  var subject = '[Persetujuan Cuti] ' + r.name + ' · ' + r.type + ' · ' + fmtDays_(r.days) + ' hari';
  var saldo = r.type === ANNUAL
    ? 'Saldo cuti tahunan ' + r.name + ': ' + fmtDays_(r.available) + ' hari' + (r.pending ? ' (' + fmtDays_(r.pending) + ' hari lain masih menunggu persetujuan)' : '') + '.'
    : 'Jenis cuti ini tidak memotong saldo cuti tahunan.';
  var html = shell_(
    '<p style="margin:0 0 6px">Halo' + (r.lead ? ' ' + esc_(firstName_(r.lead)) : '') + ',</p>' +
    '<p style="margin:0 0 16px"><b>' + esc_(r.name) + '</b> mengajukan cuti dan menunggu persetujuanmu.</p>' +
    detailTable_(r) +
    '<p style="margin:14px 0 20px;color:#6E6766;font-size:13px">' + esc_(saldo) + '</p>' +
    '<table role="presentation" cellspacing="0" cellpadding="0"><tr>' +
      btn_(base + '&d=approve', 'Setujui', '#2E8B3E') + '<td style="width:10px"></td>' +
      btn_(base + '&d=reject', 'Tolak', '#C2334D') +
    '</tr></table>' +
    '<p style="margin:18px 0 0;color:#6E6766;font-size:12px">Tombol membuka halaman konfirmasi. Keputusanmu langsung mengubah status di Leave Tracker dan dikabarkan ke ' + esc_(firstName_(r.name)) + '.</p>'
  );
  send_({
    to: r.approvers.join(','), replyTo: r.email, name: SENDER_NAME, subject: subject,
    htmlBody: html, cc: CC_EMAILS,
    body: r.name + ' mengajukan ' + r.type + ' ' + fmt_(r.start) + ' s.d. ' + fmt_(r.end) + ' (' + fmtDays_(r.days) + ' hari).\n' +
      'Alasan: ' + (r.reason || '-') + '\n\nSetujui: ' + base + '&d=approve\nTolak: ' + base + '&d=reject'
  });
}

function mailNotify_(r) {
  var subject = '[Info Cuti] ' + r.name + ' · ' + r.type + ' · ' + fmt_(r.start) + (iso_(r.start) !== iso_(r.end) ? ' s.d. ' + fmt_(r.end) : '');
  var html = shell_(
    '<p style="margin:0 0 16px">Pemberitahuan: <b>' + esc_(r.name) + '</b> mengambil cuti. Ini hanya pemberitahuan, tidak perlu persetujuan.</p>' +
    detailTable_(r) +
    '<p style="margin:14px 0 0;color:#6E6766;font-size:13px">Sudah tercatat di Leave Tracker dengan status Approved.</p>'
  );
  send_({
    to: r.approvers.join(','), replyTo: r.email, name: SENDER_NAME, subject: subject,
    htmlBody: html, cc: CC_EMAILS,
    body: 'Pemberitahuan: ' + r.name + ' mengambil ' + r.type + ' ' + fmt_(r.start) + ' s.d. ' + fmt_(r.end) + ' (' + fmtDays_(r.days) + ' hari).\nAlasan: ' + (r.reason || '-')
  });
}

function mailResult_(r) {
  if (!r.email) return;
  var ok = r.status === 'Approved';
  var subject = '[Cuti ' + (ok ? 'Disetujui' : 'Ditolak') + '] ' + r.type + ' · ' + fmt_(r.start) + (iso_(r.start) !== iso_(r.end) ? ' s.d. ' + fmt_(r.end) : '');
  var html = shell_(
    '<p style="margin:0 0 6px">Halo ' + esc_(firstName_(r.name)) + ',</p>' +
    '<p style="margin:0 0 16px">Pengajuan cutimu <b style="color:' + (ok ? '#2E8B3E' : '#C2334D') + '">' + (ok ? 'disetujui' : 'ditolak') + '</b>' +
      (r.lead ? ' oleh ' + esc_(r.lead) : '') + '.</p>' +
    detailTable_(r) +
    (r.note ? '<p style="margin:14px 0 0"><b>Catatan Lead:</b> ' + esc_(r.note) + '</p>' : '') +
    '<p style="margin:14px 0 0;color:#6E6766;font-size:13px">' +
      (ok ? (r.type === ANNUAL ? 'Saldo cuti tahunanmu sudah diperbarui. ' : '') + 'Selamat cuti!' : 'Kalau ditolak, kamu tidak boleh tetap mengambil cuti. Diskusikan jadwal lain dengan Lead.') +
      ' <a href="' + SITE + '" style="color:#2A2D5C">Lihat riwayat cuti</a></p>'
  );
  send_({
    to: r.email, name: SENDER_NAME, subject: subject, htmlBody: html,
    body: 'Pengajuan cuti ' + r.type + ' ' + fmt_(r.start) + ' s.d. ' + fmt_(r.end) + ' ' + (ok ? 'disetujui' : 'ditolak') + '.' + (r.note ? '\nCatatan Lead: ' + r.note : '')
  });
}

function detailTable_(r) {
  var rows = [
    ['Nama', r.name], ['Jenis cuti', r.type],
    ['Tanggal', fmt_(r.start) + (iso_(r.start) !== iso_(r.end) ? ' s.d. ' + fmt_(r.end) : '')],
    ['Jumlah hari', fmtDays_(r.days) + ' hari'], ['Alasan', r.reason || '-']
  ];
  return '<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;font-size:14px">' +
    rows.map(function (x) {
      return '<tr><td style="padding:8px 12px 8px 0;color:#6E6766;width:110px;vertical-align:top;border-bottom:1px solid #E9EDF4">' + x[0] +
        '</td><td style="padding:8px 0;color:#2A2D5C;font-weight:600;border-bottom:1px solid #E9EDF4">' + esc_(x[1]).replace(/\n/g, '<br>') + '</td></tr>';
    }).join('') + '</table>';
}

function btn_(href, label, color) {
  return '<td style="border-radius:999px;background:' + color + '"><a href="' + href + '" style="display:inline-block;padding:11px 26px;color:#fff;font-weight:700;font-size:15px;text-decoration:none;border-radius:999px">' + label + '</a></td>';
}

function shell_(inner) {
  return '<div style="background:#F8FAFD;padding:24px 12px;font-family:Raleway,Segoe UI,Arial,sans-serif;color:#3D3838">' +
    '<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #DCD6CF;border-radius:14px;padding:24px">' +
    '<div style="font-weight:800;color:#2A2D5C;font-size:16px;margin-bottom:16px">Pengajuan Cuti · Smartick Indonesia</div>' +
    inner + '</div></div>';
}

/* ---------- sheet helpers ---------- */

function ss_() { return SpreadsheetApp.openById(SHEET_ID); }

function tabsExist_(y) {
  var ss = ss_();
  return !!(ss.getSheetByName('Annual Leave Budget ' + y) && ss.getSheetByName('Leave Tracker ' + y));
}

// Saldo cuti tahunan semua karyawan di tab tahun y: {nama-lowercase: {available, used, pending}}, atau null.
var BAL_CACHE_ = {};
function balances_(y) {
  if (y in BAL_CACHE_) return BAL_CACHE_[y];
  if (!tabsExist_(y)) return (BAL_CACHE_[y] = null);
  var out = {};
  readEmployees_(budgetSheet_(y), y).forEach(function (x) {
    out[x.name.trim().toLowerCase()] = { available: x.available, used: x.used, pending: 0 };
  });
  readTracker_(trackerSheet_(y)).forEach(function (r) {
    var b = out[r.name.trim().toLowerCase()];
    if (b && r.type === ANNUAL && PENDING.indexOf(r.status) > -1) b.pending += r.days;
  });
  return (BAL_CACHE_[y] = out);
}
function balance_(y, name) {
  var all = balances_(y);
  return all ? all[String(name).trim().toLowerCase()] || null : null;
}

/**
 * Tab tahun mana yang dipakai untuk sebuah pengajuan (SOP: sisa cuti tahunan boleh dibawa ke
 * tahun berikutnya dan harus diambil sebelum 31 Maret):
 *  - Annual Leave yang jatuh 1 Jan – 31 Mar dan sisa tahun lalu masih cukup → tab tahun lalu (carry-over).
 *  - Kalau sisa tahun lalu ada tapi kurang → minta dipecah: pakai sisa tahun lalu dulu.
 *  - Selain itu → tab sesuai tahun tanggal mulai (atau tahun terakhir yang ada kalau tab-nya belum dibuat).
 */
function plan_(name, type, start, end, days) {
  var Y = start.getFullYear();
  var mar31 = new Date(Y, 2, 31);
  if (type === ANNUAL && start <= mar31 && tabsExist_(Y - 1)) {
    if (!tabsExist_(Y)) return { year: Y - 1, carry: true };
    var prev = balance_(Y - 1, name);
    var can = prev ? Math.max(0, prev.available - prev.pending) : 0;
    if (can > 0) {
      if (end <= mar31 && days <= can) return { year: Y - 1, carry: true };
      throw new Error('Sisa cuti ' + (Y - 1) + ' kamu masih ' + fmtDays_(can) + ' hari dan harus dipakai sampai 31 Maret ' + Y +
        '. Ajukan dulu maksimal ' + fmtDays_(can) + ' hari (sampai 31 Maret) untuk memakai sisa itu, lalu sisanya di pengajuan terpisah.');
    }
  }
  var year = resolveYear_(Y);
  if (resolveYear_(end.getFullYear()) !== year) throw new Error('Pengajuan yang melewati pergantian tahun perlu dipisah per tahun.');
  return { year: year, carry: type === ANNUAL && year < Y };
}

function tabYears_() {
  var names = {};
  ss_().getSheets().forEach(function (sh) { names[sh.getName()] = true; });
  var out = [];
  Object.keys(names).forEach(function (n) {
    var m = /^Annual Leave Budget (\d{4})$/.exec(n);
    if (m && names['Leave Tracker ' + m[1]]) out.push(Number(m[1]));
  });
  return out.sort();
}

// Tahun tab yang dipakai: tahun yang diminta kalau tab "Annual Leave Budget <tahun>" dan
// "Leave Tracker <tahun>" sudah ada; kalau belum (mis. cuti Januari tahun depan), pakai tahun terakhir yang ada.
function resolveYear_(year) {
  var ss = ss_();
  for (var y = year; y >= year - 3; y--) {
    if (ss.getSheetByName('Annual Leave Budget ' + y) && ss.getSheetByName('Leave Tracker ' + y)) return y;
  }
  throw new Error('Tab "Annual Leave Budget ' + year + '" dan "Leave Tracker ' + year + '" belum ada. Hubungi HR.');
}

function budgetSheet_(year) {
  var sh = ss_().getSheetByName('Annual Leave Budget ' + year);
  if (!sh) throw new Error('Tab "Annual Leave Budget ' + year + '" belum ada. Hubungi HR.');
  return sh;
}

function trackerSheet_(year) {
  var sh = ss_().getSheetByName('Leave Tracker ' + year);
  if (!sh) throw new Error('Tab "Leave Tracker ' + year + '" belum ada. Hubungi HR.');
  return sh;
}

function logSheet_() {
  var sh = ss_().getSheetByName(LOG_SHEET);
  if (!sh) {
    sh = ss_().insertSheet(LOG_SHEET);
    sh.getRange(1, 1, 1, LOG_HEAD.length).setValues([LOG_HEAD]);
    sh.setFrozenRows(1);
    return sh;
  }
  var w = sh.getLastColumn();
  var h = sh.getRange(1, 1, 1, Math.max(w, 1)).getDisplayValues()[0].map(function (x) { return String(x).trim(); });
  if (h.length < LOG_HEAD.length || h[LOG_HEAD.length - 1] !== LOG_HEAD[LOG_HEAD.length - 1]) {
    for (var i = 0; i < LOG_HEAD.length; i++) if (!h[i]) sh.getRange(1, i + 1).setValue(LOG_HEAD[i]);
  }
  return sh;
}

function logCols_(sh) {
  var keys = ['submitted', 'id', 'email', 'name', 'type', 'start', 'end', 'days', 'reason', 'trackerRow',
              'lead', 'leadEmail', 'status', 'token', 'decided', 'note'];
  var c = {};
  keys.forEach(function (k, i) { c[k] = i; });
  return c;
}

function headerMap_(sh) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  var m = {};
  h.forEach(function (v, i) { var k = String(v).trim().toLowerCase(); if (k && !(k in m)) m[k] = i; });
  return {
    raw: m,
    requested: m['date requested'], leave: m['date leave'], name: m['name'],
    status: m['status'], duration: m['duration'], types: m['types'],
    reason: ['reason', 'alasan', 'keterangan'].map(function (k) { return m[k]; }).filter(function (x) { return x !== undefined; })[0]
  };
}

/* Alasan cuti yang diajukan lewat web, dari tab Pengajuan Web: kunci nama|tanggal mulai|jenis. */
function reasonKey_(name, start, type) { return normName_(name) + '|' + String(start || '') + '|' + String(type || '').toLowerCase(); }
function reasons_() {
  var out = {}, sh = ss_().getSheetByName(LOG_SHEET);
  if (!sh || sh.getLastRow() < 2) return out;
  var c = logCols_(sh);
  sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(sh.getLastColumn(), c.reason + 1)).getValues().forEach(function (r) {
    var why = String(r[c.reason] || '').trim();
    if (why) out[reasonKey_(r[c.name], iso_(r[c.start]), r[c.type])] = why; // baris terbaru menang
  });
  return out;
}

function put_(row, col, key, val) {
  var i = col.raw[key];
  if (i === undefined) throw new Error('Kolom "' + key + '" tidak ditemukan di tracker.');
  row[i] = val;
}

function lastDataRow_(sh, nameCol) {
  var n = sh.getLastRow();
  if (n < 2) return 1;
  var v = sh.getRange(2, nameCol + 1, n - 1, 1).getDisplayValues();
  for (var i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim()) return i + 2;
  return 1;
}

function readEmployees_(sh, year) {
  var v = sh.getDataRange().getValues();
  var h = v[0].map(function (x) { return String(x).trim().toLowerCase(); });
  var iName = h.indexOf('name'), iDiv = h.indexOf('division'), iEmail = h.indexOf('email');
  var iLead = h.indexOf('lead'), iLeadEmail = h.indexOf('email lead');
  if (iLeadEmail < 0) iLeadEmail = h.indexOf('lead email');
  var iAvail = h.indexOf('available leave ' + year), iUsed = h.indexOf('used leaves');
  if (iAvail < 0) iAvail = findStart_(h, 'available leave');
  if (iName < 0 || iAvail < 0 || iUsed < 0) throw new Error('Header Annual Leave Budget ' + year + ' tidak sesuai.');
  var out = [];
  for (var r = 1; r < v.length; r++) {
    var name = String(v[r][iName]).trim();
    if (!name) continue;
    out.push({
      row: r + 1,
      name: name,
      division: iDiv > -1 ? String(v[r][iDiv]).trim() : '',
      email: iEmail > -1 ? String(v[r][iEmail]).trim().toLowerCase() : '',
      lead: iLead > -1 ? String(v[r][iLead]).trim() : '',
      leadEmails: iLeadEmail > -1 ? splitEmails_(v[r][iLeadEmail]) : [],
      available: num_(v[r][iAvail]),
      used: num_(v[r][iUsed])
    });
  }
  return out;
}

// Tanpa nama Lead → cuti langsung Approved, email hanya pemberitahuan.
function isNotifyOnly_(p) { return !p.lead; }

function readTracker_(sh) {
  var col = headerMap_(sh);
  var n = sh.getLastRow();
  if (n < 2) return [];
  var v = sh.getRange(2, 1, n - 1, sh.getLastColumn()).getValues();
  var out = [];
  v.forEach(function (r) {
    var name = String(r[col.name] || '').trim();
    if (!name) return;
    out.push({
      requested: iso_(r[col.requested]),
      start: iso_(r[col.leave]),
      name: name,
      status: String(r[col.status] || '').trim(),
      days: num_(r[col.duration]),
      type: String(r[col.types] || '').trim(),
      reason: col.reason === undefined ? '' : String(r[col.reason] || '').trim()
    });
  });
  return out;
}

// Cari karyawan yang sedang login: lewat kolom Email di Annual Leave Budget. Kalau belum ada,
// cocokkan nama akun Google dengan kolom Name (harus tepat satu yang cocok), lalu simpan emailnya
// ke kolom Email supaya berikutnya langsung dikenali.
function identify_(budget, emp, user) {
  var byEmail = matchByEmail_(emp, user.email);
  if (byEmail) return byEmail;
  var g = normName_(user.name);
  if (!g) return null;
  var gt = g.split(' ');
  var taken = {};
  emp.forEach(function (p) { if (p.email) taken[p.name] = true; });
  var exact = emp.filter(function (p) { return !taken[p.name] && normName_(p.name) === g; });
  var cand = exact.length ? exact : emp.filter(function (p) {
    if (taken[p.name]) return false;
    var pt = normName_(p.name).split(' ');
    return gt.length >= 2 && gt.every(function (t) { return pt.indexOf(t) > -1; });
  });
  if (cand.length !== 1) return null;
  var p = cand[0];
  var col = emailCol_(budget);
  if (col) {
    var cell = budget.getRange(p.row, col);
    if (!String(cell.getValue()).trim()) cell.setValue(user.email);
  }
  p.email = user.email;
  return p;
}

function emailCol_(sh) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  for (var i = 0; i < h.length; i++) if (String(h[i]).trim().toLowerCase() === 'email') return i + 1;
  return 0;
}

function isAdmin_(email) { return splitEmails_(ADMIN_EMAILS).indexOf(String(email || '').toLowerCase()) > -1; }

function normName_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Perbaikan sekali jalan (jalankan dari editor):
 *  - ganti nama "Lana Bainatul Husna" → "Lana Banatulhusna" di semua tab (nilai sel & dropdown);
 *  - tambah kolom "Email" di Annual Leave Budget tahun ini dan isi email yang sudah diketahui
 *    (dari pasangan Lead → Email Lead dan ADMIN_EMAILS).
 */
function oneTimeFixes() {
  var ss = ss_();
  var oldN = 'Lana Bainatul Husna', newN = 'Lana Banatulhusna';
  var n = ss.createTextFinder(oldN).matchCase(true).matchEntireCell(true).replaceAllWith(newN);
  ss.getSheets().forEach(function (sh) {
    var w = sh.getLastColumn(), h = sh.getLastRow();
    if (!w || h < 2) return;
    var rules = sh.getRange(2, 1, 1, w).getDataValidations()[0];
    rules.forEach(function (rule, i) {
      if (!rule || rule.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return;
      var args = rule.getCriteriaValues();
      var list = args[0];
      if (list.indexOf(oldN) < 0) return;
      var fixed = list.map(function (x) { return x === oldN ? newN : x; });
      var nr = rule.copy().requireValueInList(fixed, args[1] !== false).build();
      sh.getRange(2, i + 1, h - 1, 1).setDataValidation(nr);
    });
  });
  var year = currentYear_();
  var budget = budgetSheet_(year);
  var col = emailCol_(budget);
  if (!col) { col = budget.getLastColumn() + 1; budget.getRange(1, col).setValue('Email'); }
  var emp = readEmployees_(budget, year);
  var known = {};
  emp.forEach(function (p) { if (p.lead && p.leadEmails.length === 1) known[normName_(p.lead)] = p.leadEmails[0]; });
  splitEmails_(ADMIN_EMAILS).forEach(function (e) {
    var local = e.split('@')[0].replace(/[._]/g, ' ');
    emp.forEach(function (p) { if (normName_(p.name) === normName_(local)) known[normName_(p.name)] = e; });
  });
  var filled = [];
  emp.forEach(function (p) {
    var e = known[normName_(p.name)];
    var cell = budget.getRange(p.row, col);
    if (e && !String(cell.getValue()).trim()) { cell.setValue(e); filled.push(p.name + ' → ' + e); }
  });
  console.log('Nama diganti: ' + n + ' sel. Email diisi: ' + filled.length + '\n' + filled.join('\n'));
  return { renamed: n, emailFilled: filled, emailColumn: col };
}

function matchByEmail_(emp, email) {
  email = String(email || '').toLowerCase();
  for (var i = 0; i < emp.length; i++) if (emp[i].email && emp[i].email === email) return emp[i];
  return null;
}

/* ---------- auth ---------- */

function verify_(token) {
  if (!token) throw new Error('auth: belum login');
  var cache = CacheService.getScriptCache();
  var key = 'tok_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('auth: sesi tidak valid, masuk lagi');
  var c = JSON.parse(r.getContentText());
  if (c.aud !== CLIENT_ID) throw new Error('auth: token tidak dikenali');
  if (c.hd !== DOMAIN || String(c.email_verified) !== 'true' || !/@smartick\.id$/i.test(c.email || '')) {
    throw new Error('auth: hanya akun @smartick.id');
  }
  var user = { email: String(c.email).toLowerCase(), name: c.name || c.email };
  var ttl = Math.min(600, Math.max(0, Number(c.exp) - Math.floor(Date.now() / 1000) - 30));
  if (ttl > 0) cache.put(key, JSON.stringify(user), ttl);
  return user;
}

/* ---------- utils ---------- */

function respond_(fn) {
  var out;
  try { out = { ok: true, data: fn() }; }
  catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function currentYear_() { return Number(Utilities.formatDate(new Date(), TZ, 'yyyy')); }
function dateOnly_(d) { return parseIso_(Utilities.formatDate(d, TZ, 'yyyy-MM-dd')); }
function parseIso_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function iso_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || ''); }
function fmt_(d) {
  if (!(d instanceof Date)) return String(d || '');
  var bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  var p = Utilities.formatDate(d, TZ, 'd-M-yyyy').split('-');
  return p[0] + ' ' + bln[Number(p[1]) - 1] + ' ' + p[2];
}
function fmtDays_(n) { return String(n).replace('.', ','); }
function num_(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function same_(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }
function findStart_(arr, prefix) { for (var i = 0; i < arr.length; i++) if (arr[i].indexOf(prefix) === 0) return i; return -1; }
function splitEmails_(v) {
  return String(v || '').split(/[\s,;]+/).map(function (s) { return s.trim().toLowerCase(); })
    .filter(function (s) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s); });
}
function firstName_(n) { return String(n || '').trim().split(/\s+/)[0]; }
function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function safeEq_(a, b) {
  if (a.length !== b.length) return false;
  var x = 0;
  for (var i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

/** Jalankan sekali dari editor untuk memberi izin kirim email (opsional; deploy juga akan meminta). */
function authorize() {
  MailApp.getRemainingDailyQuota();
  ss_().getName();
}
