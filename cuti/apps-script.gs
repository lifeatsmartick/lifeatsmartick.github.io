/**
 * Backend Pengajuan Cuti — lifeatsmartick.github.io/cuti/
 *
 * Pasang sebagai proyek Apps Script (script.google.com → New project, atau
 * Extensions → Apps Script di spreadsheet Leave Tracker), lalu
 * Deploy → New deployment → Web app:
 *   Execute as: Me   ·   Who has access: Anyone
 * Salin URL /exec ke konstanta LEAVE_API di cuti/index.html.
 *
 * Yang dilakukan:
 *  GET  ?token=…            → daftar karyawan + saldo, riwayat cuti tahun ini
 *  POST {token, action:'submit', …} → tambah baris status "Requested" ke
 *       "Leave Tracker <tahun>" + catat detail lengkap di tab "Pengajuan Web".
 * Saldo tetap dihitung oleh rumus di "Annual Leave Budget <tahun>"
 * (hanya Annual Leave berstatus Approved yang memotong saldo).
 *
 * Keamanan: setiap request memverifikasi ID token Google ke server Google
 * dan hanya menerima akun @smartick.id yang terverifikasi.
 */

var SHEET_ID = '1LbjGs7dCP97Oa0ymLx71f4y0rL-DX7zssE8TOGp7-Yk'; // spreadsheet Leave Tracker
var CLIENT_ID = '664611921919-urkvj5d2hn1bagrm3mbt9qpdt1pkm6gc.apps.googleusercontent.com';
var DOMAIN = 'smartick.id';
var TZ = 'Asia/Jakarta';
var LOG_SHEET = 'Pengajuan Web';
// Opsional: email yang dikabari setiap ada pengajuan baru, pisahkan dengan koma.
var NOTIFY_EMAILS = '';

var TYPES = ['Annual Leave', 'Sick Leave', 'Menstrual Leave', 'Wedding Leave',
             'Maternal/Miscarriage Leave', 'Urgent Matter Leave'];
var ANNUAL = 'Annual Leave';
var PENDING = ['Requested', 'In Review'];

function doGet(e) {
  return respond_(function () {
    var user = verify_(e.parameter.token);
    var year = Number(e.parameter.year) || currentYear_();
    return loadData_(year, user);
  });
}

function doPost(e) {
  return respond_(function () {
    var body = JSON.parse((e.postData && e.postData.contents) || '{}');
    var user = verify_(body.token);
    if (body.action === 'submit') return submit_(body, user);
    throw new Error('Aksi tidak dikenal.');
  });
}

/* ---------- data ---------- */

function loadData_(year, user) {
  var budget = budgetSheet_(year);
  var emp = readEmployees_(budget, year);
  var track = readTracker_(trackerSheet_(year));
  emp.forEach(function (p) {
    p.pending = 0;
    track.forEach(function (r) {
      if (same_(r.name, p.name) && r.type === ANNUAL && PENDING.indexOf(r.status) > -1) p.pending += r.days;
    });
  });
  var mine = matchByEmail_(emp, user.email);
  return {
    year: year,
    types: TYPES,
    employees: emp.map(function (p) {
      return { name: p.name, division: p.division, available: p.available, used: p.used, pending: p.pending };
    }),
    me: mine ? mine.name : '',
    history: track.map(function (r) {
      return { requested: r.requested, start: r.start, name: r.name, status: r.status, days: r.days, type: r.type };
    })
  };
}

function submit_(b, user) {
  var type = String(b.type || '');
  if (TYPES.indexOf(type) < 0) throw new Error('Jenis cuti tidak valid.');
  var start = parseIso_(b.start), end = parseIso_(b.end);
  if (!start || !end) throw new Error('Tanggal belum lengkap.');
  if (end < start) throw new Error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
  var year = start.getFullYear();
  if (end.getFullYear() !== year) throw new Error('Pengajuan yang melewati pergantian tahun perlu dipisah per tahun.');
  var days = Math.round(Number(b.days) * 2) / 2;
  var maxDays = Math.round((end - start) / 864e5) + 1;
  if (!(days >= 0.5) || days > maxDays) throw new Error('Jumlah hari cuti tidak valid.');
  var reason = String(b.reason || '').slice(0, 1000);

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = loadData_(year, user);
    var name = data.me || String(b.name || '');
    var p = null;
    data.employees.forEach(function (x) { if (same_(x.name, name)) p = x; });
    if (!p) throw new Error('Nama "' + name + '" tidak ada di Annual Leave Budget ' + year + '. Hubungi HR.');
    if (type === ANNUAL) {
      var can = p.available - p.pending;
      if (days > can) {
        throw new Error('Saldo cuti tahunan tidak cukup: sisa ' + p.available + ' hari' +
          (p.pending ? ', ' + p.pending + ' hari sedang menunggu persetujuan' : '') +
          '. Hubungi HR untuk unpaid leave.');
      }
    }

    var sh = trackerSheet_(year);
    var col = headerMap_(sh);
    var row = [];
    var width = sh.getLastColumn();
    for (var i = 0; i < width; i++) row.push('');
    var today = dateOnly_(new Date());
    put_(row, col, 'date requested', today);
    put_(row, col, 'date leave', start);
    put_(row, col, 'name', p.name);
    put_(row, col, 'status', 'Requested');
    put_(row, col, 'duration', days);
    put_(row, col, 'types', type);
    var at = lastDataRow_(sh, col.name) + 1;
    sh.getRange(at, 1, 1, width).setValues([row]);

    var id = Utilities.getUuid().slice(0, 8).toUpperCase();
    logSheet_().appendRow([new Date(), id, user.email, p.name, type, start, end, days, reason, 'Leave Tracker ' + year + ' baris ' + at]);
    notify_(id, user, p.name, type, start, end, days, reason);
    return { id: id, row: at, name: p.name };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- sheet helpers ---------- */

function ss_() { return SpreadsheetApp.openById(SHEET_ID); }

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
    sh.appendRow(['Dikirim', 'ID', 'Email', 'Nama', 'Jenis Cuti', 'Mulai', 'Selesai', 'Hari', 'Alasan', 'Baris Tracker']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function headerMap_(sh) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
  var m = {};
  h.forEach(function (v, i) { var k = String(v).trim().toLowerCase(); if (k && !(k in m)) m[k] = i; });
  return {
    raw: m,
    requested: m['date requested'], leave: m['date leave'], name: m['name'],
    status: m['status'], duration: m['duration'], types: m['types']
  };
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
  var iAvail = h.indexOf(('available leave ' + year)), iUsed = h.indexOf('used leaves');
  if (iAvail < 0) iAvail = findStart_(h, 'available leave');
  if (iName < 0 || iAvail < 0 || iUsed < 0) throw new Error('Header Annual Leave Budget ' + year + ' tidak sesuai.');
  var out = [];
  for (var r = 1; r < v.length; r++) {
    var name = String(v[r][iName]).trim();
    if (!name) continue;
    out.push({
      name: name,
      division: iDiv > -1 ? String(v[r][iDiv]).trim() : '',
      email: iEmail > -1 ? String(v[r][iEmail]).trim().toLowerCase() : '',
      available: num_(v[r][iAvail]),
      used: num_(v[r][iUsed])
    });
  }
  return out;
}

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
      type: String(r[col.types] || '').trim()
    });
  });
  return out;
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

function notify_(id, user, name, type, start, end, days, reason) {
  if (!NOTIFY_EMAILS) return;
  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAILS,
      replyTo: user.email,
      subject: '[Cuti] ' + name + ' · ' + type + ' · ' + days + ' hari',
      body: 'Pengajuan cuti baru (ID ' + id + ')\n\n' +
        'Nama   : ' + name + ' (' + user.email + ')\n' +
        'Jenis  : ' + type + '\n' +
        'Tanggal: ' + fmt_(start) + ' s.d. ' + fmt_(end) + ' (' + days + ' hari)\n' +
        'Alasan : ' + (reason || '-') + '\n\n' +
        'Status di Leave Tracker: Requested. Ubah ke Approved/Rejected di spreadsheet.\n' +
        ss_().getUrl()
    });
  } catch (e) { /* email gagal tidak membatalkan pengajuan */ }
}

function currentYear_() { return Number(Utilities.formatDate(new Date(), TZ, 'yyyy')); }
function dateOnly_(d) { var s = Utilities.formatDate(d, TZ, 'yyyy-MM-dd'); return parseIso_(s); }
function parseIso_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
function iso_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v || ''); }
function fmt_(d) { return Utilities.formatDate(d, TZ, 'd MMM yyyy'); }
function num_(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function same_(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }
function findStart_(arr, prefix) { for (var i = 0; i < arr.length; i++) if (arr[i].indexOf(prefix) === 0) return i; return -1; }
