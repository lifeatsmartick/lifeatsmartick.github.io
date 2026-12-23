/**
 * Smartick School Report Generator — Apps Script backend.
 *
 * Script properties (Project Settings → Script properties):
 *   DB_URL            Cloud SQL: jdbc:google:mysql://PROJECT:REGION:INSTANCE/smartick
 *                     other MySQL: jdbc:mysql://HOST:3306/smartick   (required for "Run queries")
 *   DB_USER / DB_PASS read-only MySQL user
 *   UNIT_JOIN         optional, e.g.  LEFT JOIN unidad un ON un.id = cuu.unidad
 *   UNIT_SECTION_EXPR optional, e.g.  un.seccion
 *   UNIT_LEVEL_EXPR   optional, e.g.  un.nivel
 *   UNIT_CATALOG_SHEET_ID   optional Google Sheet: Kurikulum Smartick (tab "Complete Units") or any tab with units | section | level (ordinal)
 *   UNIT_CATALOG_SHEET_NAME optional tab name (default: "Complete Units", else the first tab)
 *   (file templates.gs holds the template rules; it is not in the public repo)
 *   TEMPLATE_TRIWULAN optional Slides id (default: "Laporan Smartick ke YBKI")
 *   TEMPLATE_TAHUNAN  optional Slides id (default: "Laporan Smartick ke Sekolah Alkhairiyah")
 *   OUTPUT_FOLDER_ID  optional Drive folder for generated decks / sheets / files
 *
 * The page lifeatsmartick.github.io/laporan-sekolah/ does all calculations in the browser;
 * this script only talks to MySQL, Drive, Slides and Sheets, after verifying the
 * caller's Google sign-in (@smartick.id). Deploy: Web app, Execute as Me, Anyone.
 */
var P = PropertiesService.getScriptProperties();
var DEFAULT_TEMPLATES = {
  triwulan: '1c9nxoIuwiT1vaLQJYrw8d6RyZRJQYAHuA7TBNwEepyI',
  tahunan: '1L1oDGN6tWo4WjPNEKwcofnDKU35GW4wgToha9GRmZmc',
};
// Same Google sign-in client as lifeatsmartick.github.io (assets/auth.js) and cuti/apps-script.gs
var CLIENT_ID = '664611921919-urkvj5d2hn1bagrm3mbt9qpdt1pkm6gc.apps.googleusercontent.com';
var DOMAIN = 'smartick.id';
var USER = null; // the verified @smartick.id user of the current request

/* =============================================================== API
   The page (lifeatsmartick.github.io/laporan-sekolah/) POSTs {token, fn, args}.
   Every request is verified with Google before anything runs. All other
   functions end with "_" so they cannot be called any other way. */
/* Only what the page uses. The old Google Slides/Sheet actions (saveFile, sheet*, tpl*, deck*, getTemplatesJs)
   are no longer callable: they let any signed-in account write files into the owner's Drive and could return
   template text that quotes children's names. */
var API = { getSetup: getSetup_, getCatalog: getCatalog_, queryStudents: queryStudents_, queryBatch: queryBatch_ };
/* Actions that read student data from the database: only for the accounts in the script properties
   ALLOWED_EMAILS (comma separated) or ALLOWED_GROUPS (Google Group addresses, comma separated).
   With neither set, nobody can run them. */
var DB_ACTIONS = { queryStudents: true, queryBatch: true };
function doGet() {
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data: 'Smartick report API. Use the page at lifeatsmartick.github.io/laporan-sekolah/.' }))
    .setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  var out;
  try {
    var body = JSON.parse((e.postData && e.postData.contents) || '{}');
    USER = verify_(body.token);
    out = { ok: true, data: dispatch_(body.fn, body.args || []) };
  } catch (err) { out = { ok: false, error: String(err && err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function dispatch_(fn, args) {
  if (!Object.prototype.hasOwnProperty.call(API, fn)) throw new Error('Unknown action: ' + fn);
  if (DB_ACTIONS[fn]) {
    if (!allowed_(USER.email)) throw new Error('Akun ' + USER.email + ' belum diberi akses ke data murid. Minta admin menambahkannya ke ALLOWED_EMAILS di Apps Script.');
    // audit trail: who pulled which scope (Apps Script → Executions / Cloud Logging)
    console.log(JSON.stringify({ audit: fn, user: USER.email, scope: fn === 'queryStudents' ? args[0] : { batch: (args[0] || []).length, period: args[1] } }));
  }
  try {
    return API[fn].apply(null, args);
  } catch (err) {
    var msg = String(err && err.message || err);
    // database errors can contain table names and query text: keep them in the log, not in the browser
    if (DB_ACTIONS[fn] && /sql|jdbc|syntax|column|table/i.test(msg) && !/^(Set at least|Daftar username|Batch too large)/.test(msg)) {
      console.error(JSON.stringify({ dbError: msg, user: USER.email, fn: fn }));
      throw new Error('Query ke database gagal. Detailnya tercatat di log Apps Script; kabari admin.');
    }
    throw err;
  }
}
function allowed_(email) {
  email = String(email || '').toLowerCase();
  var list = function (k) { return String(P.getProperty(k) || '').split(',').map(function (x) { return x.trim().toLowerCase(); }).filter(String); };
  if (list('ALLOWED_EMAILS').indexOf(email) > -1) return true;
  return list('ALLOWED_GROUPS').some(function (g) {
    try { return GroupsApp.getGroupByEmail(g).hasUser(email); } catch (e) { return false; }
  });
}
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
  if (c.hd !== DOMAIN || String(c.email_verified) !== 'true' || !/@smartick\.id$/i.test(c.email || '')) throw new Error('auth: hanya akun @smartick.id');
  var user = { email: String(c.email).toLowerCase(), name: c.name || c.email };
  var ttl = Math.min(600, Math.max(0, Number(c.exp) - Math.floor(Date.now() / 1000) - 30));
  if (ttl > 0) cache.put(key, JSON.stringify(user), ttl);
  return user;
}
/** Give the person who asked edit access to a file the script created (the script runs as its owner),
    and remember that this user may edit it through the API. */
function shareWithUser_(fileId) {
  own_(fileId);
  if (!USER || !USER.email) return;
  try { DriveApp.getFileById(fileId).addEditor(USER.email); } catch (e) { /* already has access through the folder */ }
}
/* The script runs as its owner, so the edit actions must only touch files this script created for the
   same user (within 6 hours). Otherwise anyone signed in could edit any file the owner can edit. */
function own_(fileId) { CacheService.getScriptCache().put('own_' + fileId, USER ? USER.email : '-', 21600); }
function requireOwn_(fileId) {
  var who = CacheService.getScriptCache().get('own_' + String(fileId));
  if (!who || (USER && who !== USER.email)) throw new Error('This file was not created by this generator in your session. Start again with "Create Google Slides + Sheet".');
}

/* A rerun of the same report (same user, same file name) updates the files made last time instead of
   making new ones. The ids live in script properties, keyed by user + kind + name. */
function outKey_(kind, name) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, (USER ? USER.email : '-') + '|' + kind + '|' + name);
  return 'out_' + kind + '_' + Utilities.base64EncodeWebSafe(d).replace(/=+$/, '');
}
function prevFile_(kind, name) {
  var id = P.getProperty(outKey_(kind, name));
  if (!id) return null;
  try { var f = DriveApp.getFileById(id); return f.isTrashed() ? null : f; } catch (e) { return null; }
}
function rememberFile_(kind, name, id) { P.setProperty(outKey_(kind, name), id); }

function getSetup_() {
  return {
    db: !!P.getProperty('DB_URL'),
    unitJoin: !!(P.getProperty('UNIT_JOIN') && P.getProperty('UNIT_SECTION_EXPR') && P.getProperty('UNIT_LEVEL_EXPR')),
    catalog: !!P.getProperty('UNIT_CATALOG_SHEET_ID'),
    folder: P.getProperty('OUTPUT_FOLDER_ID') || '',
    user: USER ? USER.email : '',
    allowed: !!(USER && allowed_(USER.email)),
  };
}
/** Template rules (they quote the original decks, which contain children's names) live only in this
    project, in the script file "templates.gs" (TEMPLATES_B64), never in the public repository. */
function getTemplatesJs_() {
  if (typeof TEMPLATES_B64 === 'undefined') throw new Error('Script file "templates" is missing in the Apps Script project.');
  return Utilities.newBlob(Utilities.base64Decode(TEMPLATES_B64)).getDataAsString('UTF-8');
}

/* =============================================================== MySQL */
/** Cloud SQL URLs (jdbc:google:mysql://project:region:instance/db) need getCloudSqlConnection; anything else uses getConnection. */
function conn_() {
  var url = P.getProperty('DB_URL'), user = P.getProperty('DB_USER'), pass = P.getProperty('DB_PASS');
  if (!url) throw new Error('DB_URL is not set in the script properties.');
  if (/^jdbc:google:/i.test(url)) {
    // The Cloud SQL connector rejects MySQL driver options such as ?allowPublicKeyRetrieval=true&useSSL=false; it needs none of them.
    return Jdbc.getCloudSqlConnection(url.split('?')[0], user, pass);
  }
  return Jdbc.getConnection(url, user, pass);
}
function where_(s) {
  s = s || {};
  var c = [], p = [], tag = false;
  var clean = function (a) { return (a || []).map(function (x) { return String(x).trim(); }).filter(String); };
  var ids = clean(s.tutorIds), names = clean(s.tutorNames), tags = clean(s.tags);
  var users = clean(s.usernames);
  if (users.length > 10000) throw new Error('Daftar username terlalu panjang (maks. 10.000).');
  if (users.length) { c.push('a.usuario IN (' + users.map(function () { return '?'; }).join(',') + ')'); p = p.concat(users); }
  if (ids.length) { c.push('t.id IN (' + ids.map(function () { return '?'; }).join(',') + ')'); p = p.concat(ids); }
  if (names.length) { c.push('t.nombre IN (' + names.map(function () { return '?'; }).join(',') + ')'); p = p.concat(names); }
  if (tags.length) { c.push('e.nombre IN (' + tags.map(function () { return '?'; }).join(',') + ')'); p = p.concat(tags); tag = true; }
  if (s.minSessions != null && s.minSessions !== '') { c.push('cu.num_sesiones_totales >= ?'); p.push(Math.max(0, parseInt(s.minSessions, 10) || 0)); }
  if (!c.length) throw new Error('Set at least one filter (username list, school, tags or minimum sessions) before running the queries.');
  if (s.excludeDeleted !== false) c.push("a.usuario NOT LIKE '%borrado%'");
  return {
    sql: c.join('\n  AND '), params: p,
    tagJoin: tag ? '\nLEFT JOIN asociacion_etiqueta ae ON a.id = ae.alumno\nLEFT JOIN etiqueta e ON ae.etiqueta = e.id' : '',
  };
}
function q_(conn, sql, params) {
  var st = conn.prepareStatement(sql);
  params.forEach(function (v, i) { if (typeof v === 'number') st.setInt(i + 1, v); else st.setString(i + 1, v); });
  var rs = st.executeQuery(), md = rs.getMetaData(), n = md.getColumnCount(), cols = [], rows = [];
  for (var i = 1; i <= n; i++) cols.push(md.getColumnLabel(i));
  while (rs.next()) { var r = new Array(n); for (var k = 1; k <= n; k++) r[k - 1] = rs.getString(k); rows.push(r); }
  rs.close(); st.close();
  return { cols: cols, rows: rows };
}
/* Queries run in steps so the page can show progress and big scopes never hit the 6-minute limit:
   1. queryStudents  : the students in scope (light: no aggregates over the whole sesion table)
   2. queryBatch     : for a batch of curriculo ids: session totals, units total, units overcome (packed), sessions per month
   3. getCatalog     : the unit catalog (Kurikulum Smartick) */
function sqlMode_(conn) {
  // GROUP BY a.id with joined columns (as in student_list.sql) is refused under ONLY_FULL_GROUP_BY
  var st = conn.createStatement(); st.execute("SET SESSION sql_mode = (SELECT REPLACE(@@SESSION.sql_mode, 'ONLY_FULL_GROUP_BY', ''))"); st.close();
}
/* Active contract = the student is linked to a school contract (alumno_contrato_colegio → contrato_colegio)
   that is running on the report's cutoff date (scope.contractDate, YYYY-MM-DD; today when not given):
   started, not ended, not cancelled by then. Optional script property CONTRACT_STATES limits
   contrato_colegio.estado too (comma separated, e.g. ACTIVO). school_contract tells, for the page's note,
   whether the student's school (tutor_principal) has such a contract even without a per-student link. */
function contractSql_(date) {
  var d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? "DATE('" + date + "')" : 'CURDATE()';
  var states = String(P.getProperty('CONTRACT_STATES') || '').split(',').map(function (x) { return x.trim().replace(/[^A-Za-z0-9_ -]/g, ''); }).filter(String);
  var live = function (a) { return '(' + a + '.fecha_inicio IS NULL OR ' + a + '.fecha_inicio <= ' + d + ') AND (' + a + '.fecha_fin IS NULL OR ' + a + '.fecha_fin >= ' + d + ')'; };
  var cc = live('cc') + ' AND (cc.fecha_cancelacion IS NULL OR cc.fecha_cancelacion > ' + d + ')' +
    (states.length ? ' AND cc.estado IN (' + states.map(function (x) { return "'" + x + "'"; }).join(',') + ')' : '');
  return {
    student: 'EXISTS (SELECT 1 FROM alumno_contrato_colegio acc JOIN contrato_colegio cc ON cc.id = acc.contrato WHERE acc.alumno = a.id AND ' + live('acc') + ' AND ' + cc + ')',
    school: 'EXISTS (SELECT 1 FROM contrato_colegio cc WHERE cc.colegio = a.tutor_principal AND ' + cc + ')',
  };
}
function queryStudents_(scope) {
  var w = where_(scope), conn = conn_(), t0 = Date.now(), k = contractSql_(scope && scope.contractDate);
  try {
    sqlMode_(conn);
    var students = q_(conn, [
      'SELECT a.id AS id, a.nombre AS name, a.fecha_nacimiento AS birthdate, a.genero AS sex, a.usuario AS username,',
      '  t.nombre AS schools, c.grupo AS class_name, cu.id AS curriculo,',
      '  cu.fecha_primera_sesion AS first_session, cu.fecha_ultima_sesion AS last_session,',
      '  cu.calificacion_global AS overall_performance, cu.efectividad_media AS avg_effectiveness,',
      '  ' + k.student + ' AS active_contract, ' + k.school + ' AS school_contract',
      'FROM alumno a',
      'LEFT JOIN curriculo cu ON a.id = cu.alumno',
      'LEFT JOIN tutor t ON a.tutor_principal = t.id',
      'LEFT JOIN alumno_clase ac ON a.id = ac.alumno',
      'LEFT JOIN clase c ON ac.clase = c.id' + w.tagJoin,
      'WHERE ' + w.sql,
      'GROUP BY a.id'].join('\n'), w.params);
    students.seconds = Math.round((Date.now() - t0) / 1000);
    return students;
  } finally { conn.close(); }
}
/* period = { from, to } (YYYY-MM-DD or null): sessions, units counted and monthly figures stay inside it;
   the packed unit list keeps everything up to `to`, because units from before the period decide the level a
   student already had when it starts. */
function periodSql_(col, period) {
  var ok = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null; };
  var f = period && ok(period.from), t = period && ok(period.to), out = '';
  if (f) out += ' AND ' + col + " >= DATE('" + f + "')";
  if (t) out += ' AND ' + col + " < DATE('" + t + "') + INTERVAL 1 DAY";
  return out;
}
/* Which sesion.tipo values count as a session. Default NORMAL = the daily session (max one per day). The
   other types are placement/assessment tests, tutorials, study-plan exercises (ANONIMA), virtual-world
   practice, demo sessions… and would inflate "sessions per week". Script property SESSION_TYPES overrides
   (comma separated, e.g. NORMAL,TUTORIAL); * = all types, as the original SQL files did. */
function sessionTypeSql_(col) {
  var raw = String(P.getProperty('SESSION_TYPES') || 'NORMAL').trim();
  if (raw === '*') return '';
  var t = raw.split(',').map(function (x) { return x.trim().toUpperCase().replace(/[^A-Z0-9_]/g, ''); }).filter(String);
  return t.length ? ' AND ' + col + ' IN (' + t.map(function (x) { return "'" + x + "'"; }).join(',') + ')' : '';
}
function queryBatch_(curIds, period) {
  var ids = (curIds || []).map(function (x) { return parseInt(x, 10); }).filter(function (x) { return isFinite(x); });
  if (!ids.length) return { agg: { cols: [], rows: [] }, uni: { cols: [], rows: [] }, other: { cols: [], rows: [] }, units: { cols: [], rows: [] }, monthly: { cols: [], rows: [] } };
  if (ids.length > 1000) throw new Error('Batch too large.');
  var inList = ids.map(function () { return '?'; }).join(','), conn = conn_();
  try {
    var agg = q_(conn, [
      'SELECT curriculo, COUNT(*) AS total_sessions, SUM(duracion_segundos)/3600 AS total_duration,',
      "  SUM(CASE WHEN estado='REALIZADA' THEN 1.0 ELSE 0.0 END) AS completed_sessions,",
      "  SUM(CASE WHEN estado='REALIZADA' THEN 1.0 ELSE 0.0 END)/SUM(CASE WHEN estado<>'ANULADA' THEN 1.0 ELSE 0.0 END) AS pctg_attendance",
      'FROM sesion WHERE curriculo IN (' + inList + ')' + periodSql_('fecha', period) + sessionTypeSql_('tipo'),
      "GROUP BY curriculo HAVING COUNT(*)>0 AND SUM(CASE WHEN estado<>'ANULADA' THEN 1.0 ELSE 0.0 END)>0"].join('\n'), ids);
    // other session types, shown in their own columns (not counted as sessions)
    var other = q_(conn, "SELECT curriculo, SUM(CASE WHEN tipo='PRACTICE' THEN 1 ELSE 0 END) AS practice_sessions, " +
      "SUM(CASE WHEN tipo='TUTORIAL' THEN 1 ELSE 0 END) AS tutorial_sessions, SUM(CASE WHEN tipo='EXAMEN' THEN 1 ELSE 0 END) AS exam_sessions " +
      "FROM sesion WHERE curriculo IN (" + inList + ") AND tipo IN ('PRACTICE','TUTORIAL','EXAMEN') AND duracion_segundos > 0" + periodSql_('fecha', period) +
      " GROUP BY curriculo", ids);
    var uni = q_(conn, "SELECT curriculo, COUNT(DISTINCT unidad) AS total_units, " +
      "COUNT(DISTINCT CASE WHEN razon_superacion = 'TEST_ENTRADA' THEN unidad END) AS te_units FROM curriculo_unidad WHERE curriculo IN (" + inList +
      ") AND razon_superacion <> 'INICIO' AND superada = 1" + periodSql_('fecha_superacion', period) + " GROUP BY curriculo", ids);
    var st = conn.createStatement(); st.execute('SET SESSION group_concat_max_len = 16777216'); st.close();
    var uj = P.getProperty('UNIT_JOIN') && P.getProperty('UNIT_SECTION_EXPR') && P.getProperty('UNIT_LEVEL_EXPR');
    // every field wrapped in IFNULL: CONCAT_WS drops NULLs, which would shift the fields
    var fields = "IFNULL(DATE_FORMAT(cuu.fecha_superacion, '%Y-%m-%d %H:%i:%s'), ''), IFNULL(cuu.razon_superacion, ''), IFNULL(cuu.unidad, '')" +
      (uj ? ', IFNULL(' + P.getProperty('UNIT_SECTION_EXPR') + ", ''), IFNULL(" + P.getProperty('UNIT_LEVEL_EXPR') + ", '')" : '');
    var units = q_(conn, [
      "SELECT cuu.curriculo AS curriculo, GROUP_CONCAT(DISTINCT CONCAT_WS('~^~', " + fields + ") SEPARATOR '|~|') AS packed",
      'FROM curriculo_unidad cuu' + (uj ? '\n' + P.getProperty('UNIT_JOIN') : ''),
      'WHERE cuu.superada = 1 AND cuu.curriculo IN (' + inList + ')' + periodSql_('cuu.fecha_superacion', period && { to: period.to }),
      'GROUP BY cuu.curriculo'].join('\n'), ids);
    var monthly = q_(conn, 'SELECT YEAR(fecha) AS year, MONTH(fecha) AS month, COUNT(DISTINCT id) AS sessions, COUNT(DISTINCT curriculo) AS active_students ' +
      'FROM sesion WHERE duracion_segundos > 0 AND curriculo IN (' + inList + ')' + periodSql_('fecha', period) + sessionTypeSql_('tipo') + ' GROUP BY YEAR(fecha), MONTH(fecha)', ids);
    return { agg: agg, uni: uni, other: other, units: units, unitsHaveLevel: !!uj, monthly: monthly };
  } finally { conn.close(); }
}
function getCatalog_() { return catalog_(); }
function catalog_() {
  var id = P.getProperty('UNIT_CATALOG_SHEET_ID'); if (!id) return null;
  var ss = SpreadsheetApp.openById(id);
  var name = P.getProperty('UNIT_CATALOG_SHEET_NAME');
  // Default: the "Complete Units" tab of Kurikulum Smartick (Code I1..S2, Section ID, Unit ES, Unit EN), else the first tab.
  var sh = (name && ss.getSheetByName(name)) || ss.getSheetByName('Complete Units') || ss.getSheets()[0];
  var v = sh.getDataRange().getValues();
  return { cols: v[0].map(String), rows: v.slice(1).map(function (r) { return r.map(function (x) { return x === '' ? null : String(x); }); }) };
}
/** Run once from the editor to check the database connection and timing. */
function testConnection() {
  var conn = conn_();
  var rs = conn.createStatement().executeQuery('SELECT COUNT(*) FROM alumno'); rs.next();
  Logger.log('Connected. alumno rows: ' + rs.getString(1)); conn.close();
}

/* =============================================================== Drive helpers */
function folder_(id) {
  id = id || P.getProperty('OUTPUT_FOLDER_ID');
  return id ? DriveApp.getFolderById(id) : DriveApp.getRootFolder();
}
function saveFile_(name, b64, mime) {
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), mime || 'application/octet-stream', name);
  var f = folder_().createFile(blob);
  shareWithUser_(f.getId());
  return { url: f.getUrl(), id: f.getId(), name: f.getName() };
}
function sheetCreate_(name) {
  var prev = prevFile_('sheet', name);
  if (prev) {
    // same report as before: empty the old spreadsheet and write into it again (same link)
    var old = SpreadsheetApp.openById(prev.getId()), tabs = old.getSheets();
    var first = tabs[0];
    for (var i = tabs.length - 1; i > 0; i--) old.deleteSheet(tabs[i]);
    first.clear(); first.setFrozenRows(0); first.setName('Students');
    shareWithUser_(prev.getId());
    return { id: prev.getId(), url: old.getUrl(), replaced: true };
  }
  var ss = SpreadsheetApp.create(name);
  var file = DriveApp.getFileById(ss.getId());
  if (P.getProperty('OUTPUT_FOLDER_ID')) file.moveTo(folder_());
  shareWithUser_(ss.getId());
  rememberFile_('sheet', name, ss.getId());
  return { id: ss.getId(), url: ss.getUrl(), replaced: false };
}
function sheetWrite_(id, tab, rows, startRow, isFirstTab) {
  requireOwn_(id);
  var ss = SpreadsheetApp.openById(id);
  var sh = ss.getSheetByName(tab);
  if (!sh) { if (isFirstTab) { sh = ss.getSheets()[0]; sh.setName(tab); } else sh = ss.insertSheet(tab); }
  if (!rows.length) return true;
  var w = Math.max.apply(null, rows.map(function (r) { return r.length; }));
  rows = rows.map(function (r) { while (r.length < w) r.push(''); return r; });
  if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
  sh.getRange(startRow, 1, rows.length, w).setValues(rows);
  if (startRow === 1) { sh.setFrozenRows(1); sh.getRange(1, 1, 1, w).setFontWeight('bold').setBackground('#1A3A6B').setFontColor('#ffffff'); }
  return true;
}

/* =============================================================== Slides */
function tplId_(k) { return P.getProperty(k === 'tahunan' ? 'TEMPLATE_TAHUNAN' : 'TEMPLATE_TRIWULAN') || DEFAULT_TEMPLATES[k]; }

/* Shared planner (runs in Apps Script and in Node tests).
   rules: [{p: 'whole paragraph text'} | {f: 'substring'}, v: string | string[] | null, link?: url]
   - p  : the paragraph (trimmed, soft breaks read as spaces) must equal the text exactly
   - f  : every occurrence of the substring
   Rules are tried in order; an earlier rule claims its characters, so later rules can't overlap it.
   Occurrence k of a rule gets v[k] (arrays) or v (string); null/undefined = leave as is. */
function planParas(paraTexts, rules) {
  var counters = rules.map(function () { return 0; });
  var edits = [];
  for (var pi = 0; pi < paraTexts.length; pi++) {
    var raw = paraTexts[pi];
    var norm = raw.replace(/\u000b/g, ' ');
    var claimed = [];
    var overlaps = function (s, e) { for (var i = 0; i < claimed.length; i++) if (s < claimed[i][1] && e > claimed[i][0]) return true; return false; };
    for (var ri = 0; ri < rules.length; ri++) {
      var r = rules[ri];
      if (r.p != null) {
        var t = norm.replace(/\s+$/, ''); var lead = t.length - t.replace(/^\s+/, '').length; var tr = t.trim();
        if (tr === r.p && !overlaps(lead, lead + tr.length)) {
          claimed.push([lead, lead + tr.length]);
          edits.push({ pi: pi, s: lead, e: lead + tr.length, val: pickVal(r.v, counters[ri]), link: r.link || null, ri: ri });
          counters[ri]++;
        }
      } else if (r.f) {
        var idx = 0, j;
        while ((j = norm.indexOf(r.f, idx)) >= 0) {
          var s = j, e = j + r.f.length;
          if (!overlaps(s, e)) {
            claimed.push([s, e]);
            edits.push({ pi: pi, s: s, e: e, val: pickVal(r.v, counters[ri]), link: r.link || null, ri: ri });
            counters[ri]++;
          }
          idx = e;
        }
      }
    }
  }
  // apply order: last paragraph first, and inside a paragraph from the end, so earlier offsets stay valid
  edits.sort(function (a, b) { return b.pi - a.pi || b.s - a.s; });
  return { edits: edits.filter(function (x) { return x.val != null; }), counts: counters };
}
function pickVal(v, k) {
  if (Array.isArray(v)) return k < v.length ? v[k] : (v.length ? v[v.length - 1] : null);
  return v;
}


function walk_(els, fn) {
  els.forEach(function (el) {
    var t = el.getPageElementType();
    if (t === SlidesApp.PageElementType.GROUP) walk_(el.asGroup().getChildren(), fn);
    else fn(el, t);
  });
}
function paras_(slide) {
  var out = [];
  walk_(slide.getPageElements(), function (el, t) {
    if (t === SlidesApp.PageElementType.SHAPE) {
      el.asShape().getText().getParagraphs().forEach(function (p) { out.push(p.getRange()); });
    } else if (t === SlidesApp.PageElementType.TABLE) {
      var tb = el.asTable();
      for (var r = 0; r < tb.getNumRows(); r++) for (var c = 0; c < tb.getNumColumns(); c++) {
        try { tb.getCell(r, c).getText().getParagraphs().forEach(function (p) { out.push(p.getRange()); }); } catch (e) { /* merged cell */ }
      }
    }
  });
  return out;
}
function paraText_(r) { return r.asString().replace(/\n$/, ''); }
function slideText_(slide) { return paras_(slide).map(paraText_).join('\n').replace(/\u000b/g, ' '); }
function classify_(pres, roles) {
  return pres.getSlides().map(function (s, i) {
    var txt = slideText_(s);
    var hit = null;
    for (var k = 0; k < roles.length; k++) if (roles[k].sig.every(function (x) { return txt.indexOf(x) >= 0; })) { hit = roles[k]; break; }
    return { id: s.getObjectId(), index: i, role: hit ? hit.role : null };
  });
}
/** Chart-sized pictures / Sheets charts on a slide, top to bottom. */
function chartCands_(pres, slide) {
  var W = pres.getPageWidth(), H = pres.getPageHeight(), out = [];
  walk_(slide.getPageElements(), function (el, t) {
    if ((t === SlidesApp.PageElementType.IMAGE || t === SlidesApp.PageElementType.SHEETS_CHART) && el.getWidth() * el.getHeight() >= 0.04 * W * H) out.push(el);
  });
  return out.sort(function (a, b) { return a.getTop() - b.getTop() || a.getLeft() - b.getLeft(); });
}
function swapImage_(slide, c, dataUrl) {
  var b64 = String(dataUrl).replace(/^data:image\/\w+;base64,/, '');
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'image/png', 'chart.png');
  if (c.getPageElementType() === SlidesApp.PageElementType.IMAGE) c.asImage().replace(blob, true);
  else { slide.insertImage(blob, c.getLeft(), c.getTop(), c.getWidth(), c.getHeight()); c.remove(); }
}
/** charts: [{rank, data}] — rank 0 = the top chart on the slide. */
function replaceRanked_(pres, slide, charts) {
  var cands = chartCands_(pres, slide);
  var picks = charts.map(function (c) { return cands[c.rank] || null; }); // pick all first: swapping changes the list
  return charts.map(function (c, i) { if (!picks[i] || !c.data) return false; swapImage_(slide, picks[i], c.data); return true; });
}
function pickChart_(pres, slide, anchor) {
  var W = pres.getPageWidth(), H = pres.getPageHeight(), cands = [], anchors = [];
  walk_(slide.getPageElements(), function (el, t) {
    if (t === SlidesApp.PageElementType.IMAGE || t === SlidesApp.PageElementType.SHEETS_CHART) {
      if (el.getWidth() * el.getHeight() >= 0.04 * W * H) cands.push(el);
    } else if (anchor && t === SlidesApp.PageElementType.SHAPE) {
      if (el.asShape().getText().asString().replace(/\u000b/g, ' ').indexOf(anchor) >= 0) anchors.push(el);
    }
  });
  if (!cands.length) return null;
  var best = null;
  if (anchors.length) {
    var a = anchors[0], aBottom = a.getTop() + a.getHeight(), bestGap = Infinity;
    cands.forEach(function (c) {
      var gap = c.getTop() - aBottom;
      if (gap > -0.06 * H && Math.abs(gap) < bestGap) { bestGap = Math.abs(gap); best = c; }
    });
  }
  if (!best) best = cands.sort(function (x, y) { return y.getWidth() * y.getHeight() - x.getWidth() * x.getHeight(); })[0];
  return best;
}
function chartInfo_(pres, slide, anchor) {
  var c = pickChart_(pres, slide, anchor);
  if (!c) return null;
  return { w: c.getWidth(), h: c.getHeight(), left: c.getLeft(), top: c.getTop(), type: String(c.getPageElementType()) };
}
function replaceChart_(pres, slide, anchor, dataUrl) {
  var c = pickChart_(pres, slide, anchor);
  if (!c) return false;
  swapImage_(slide, c, dataUrl);
  return true;
}
function applyRules_(slide, rules) {
  var paras = paras_(slide);
  var plan = planParas(paras.map(paraText_), rules);
  plan.edits.forEach(function (ed) {
    var pr = paras[ed.pi];
    var sub = pr.getRange(ed.s, ed.e);
    if (ed.val === '') { sub.clear(); return; }
    var ins = sub.setText(ed.val); // returns the range of the inserted text
    if (ed.link && ins) ins.getTextStyle().setLinkUrl(ed.link);
  });
  return plan.counts;
}
function slideIndex_(pres, id) { return pres.getSlides().map(function (s) { return s.getObjectId(); }).indexOf(id); }

/** Look at a template: which slide plays which role, and the box of each chart. */
function tplInspect_(template, roles, anchors) {
  var pres = SlidesApp.openById(tplId_(template));
  var slides = classify_(pres, roles);
  slides.forEach(function (s) {
    if (s.role && anchors[s.role] !== undefined) {
      var sl = pres.getSlideById(s.id);
      s.chart = chartInfo_(pres, sl, anchors[s.role]);
      s.charts = chartCands_(pres, sl).map(function (c) { return { w: c.getWidth(), h: c.getHeight(), left: c.getLeft(), top: c.getTop() }; });
    }
  });
  return { id: pres.getId(), name: pres.getName(), url: pres.getUrl(), slides: slides };
}
/** Dry run on the template: how many times each rule would match. Nothing is changed. */
function tplDryRun_(template, ops) {
  var pres = SlidesApp.openById(tplId_(template));
  return ops.map(function (op) {
    var s = pres.getSlideById(op.slideId);
    if (!s) return { slideId: op.slideId, missing: true };
    var plan = planParas(paras_(s).map(paraText_), op.rules);
    return { slideId: op.slideId, counts: plan.counts };
  });
}
/** Copy the original template deck. Object ids are kept, so tplInspect ids stay valid. */
function deckStart_(o) {
  var src = DriveApp.getFileById(tplId_(o.template));
  var copy = src.makeCopy(o.name, folder_());
  shareWithUser_(copy.getId());
  return { deckId: copy.getId(), url: 'https://docs.google.com/presentation/d/' + copy.getId() + '/edit' };
}
/** Edit single slides: text rules + chart. */
function deckApply_(deckId, ops) {
  requireOwn_(deckId);
  var pres = SlidesApp.openById(deckId);
  var rep = ops.map(function (op) {
    var s = pres.getSlideById(op.slideId);
    if (!s) return { slideId: op.slideId, missing: true };
    var counts = applyRules_(s, op.rules || []);
    var chart = op.chart ? replaceChart_(pres, s, op.chart.anchor, op.chart.data) : null;
    var charts = op.charts ? replaceRanked_(pres, s, op.charts) : null;
    return { slideId: op.slideId, counts: counts, chart: chart, charts: charts };
  });
  pres.saveAndClose();
  return rep;
}
/** For each item, duplicate the prototype slides, put the copies before the prototypes, and edit them. */
function deckGroups_(deckId, o) {
  requireOwn_(deckId);
  var pres = SlidesApp.openById(deckId);
  var protos = o.protoIds.map(function (id) { return pres.getSlideById(id); });
  var rep = [];
  o.items.forEach(function (item) {
    var ptr = slideIndex_(pres, o.protoIds[0]);
    item.ops.forEach(function (op, k) {
      var copy = protos[k].duplicate();
      copy.move(ptr); ptr++;
      var counts = applyRules_(copy, op.rules || []);
      var chart = op.chart ? replaceChart_(pres, copy, op.chart.anchor, op.chart.data) : null;
      rep.push({ group: item.name, proto: o.protoIds[k], newId: copy.getObjectId(), counts: counts, chart: chart });
    });
  });
  pres.saveAndClose();
  return rep;
}
/** Put the slides of deck srcId into deck dstId (replacing all its slides). Masters and layouts that the old
    deck already has (it was copied from the same template) are reused, so the look stays identical. */
function swapInto_(dstId, srcId) {
  var dst = SlidesApp.openById(dstId), src = SlidesApp.openById(srcId);
  var old = dst.getSlides(), add = src.getSlides();
  if (!add.length) throw new Error('empty deck');
  add.forEach(function (sl) { dst.appendSlide(sl); });
  old.forEach(function (sl) { sl.remove(); });
  dst.saveAndClose();
}
/** Remove the original group slides and prototypes, then renumber page numbers. */
function deckFinish_(deckId, o) {
  requireOwn_(deckId);
  var pres = SlidesApp.openById(deckId);
  (o.removeIds || []).forEach(function (id) { var s = pres.getSlideById(id); if (s) s.remove(); });
  var renumbered = 0;
  if (o.renumber) {
    var H = pres.getPageHeight(), skip = o.noNumberIds || [];
    pres.getSlides().forEach(function (s, i) {
      if (skip.indexOf(s.getObjectId()) >= 0) return;
      walk_(s.getPageElements(), function (el, t) {
        if (t !== SlidesApp.PageElementType.SHAPE) return;
        var tr = el.asShape().getText(), txt = tr.asString().trim();
        if (!/^[1-9]\d?$/.test(txt)) return;
        var top = el.getTop(), size = tr.getTextStyle().getFontSize();
        if ((top < 0.14 * H || top > 0.86 * H) && (!size || size <= 18)) { var st0 = tr.asString().indexOf(txt); tr.getRange(st0, st0 + txt.length).setText(String(i + 1)); renumbered++; }
      });
    });
  }
  pres.saveAndClose();
  var finalId = deckId, replaced = false, note = '';
  if (o.name) {
    var prev = prevFile_('deck', o.name);
    if (prev && prev.getId() !== deckId) {
      try { swapInto_(prev.getId(), deckId); finalId = prev.getId(); replaced = true; }
      catch (e) {
        // could not rewrite the old deck: keep the new one and put the old one in the bin, so there is still one file
        note = String(e && e.message || e);
        try { prev.setTrashed(true); } catch (e2) { /* not ours any more */ }
      }
    }
    rememberFile_('deck', o.name, finalId);
  }
  if (finalId !== deckId) { shareWithUser_(finalId); try { DriveApp.getFileById(deckId).setTrashed(true); } catch (e) { /* ignore */ } }
  return { deckId: finalId, url: 'https://docs.google.com/presentation/d/' + finalId + '/edit', renumbered: renumbered, replaced: replaced, note: note };
}
