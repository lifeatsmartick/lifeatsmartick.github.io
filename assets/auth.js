/* Google Sign-In untuk lifeatsmartick.github.io
 * Dipakai oleh /index.html dan /okr-2027/index.html.
 *
 * Catatan keamanan: pengecekan di browser ini hanya gerbang tampilan.
 * Isi halaman tetap bisa dibaca dari source/repo publik. Data tracker
 * dilindungi karena Apps Script memverifikasi ulang token ke Google.
 */
(function () {
  'use strict';

  var CLIENT_ID = '664611921919-urkvj5d2hn1bagrm3mbt9qpdt1pkm6gc.apps.googleusercontent.com';
  var DOMAIN = 'smartick.id';
  var KEY = 'smartick_gid';
  var ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
  var REFRESH_BEFORE_MS = 5 * 60 * 1000; // coba perpanjang sesi 5 menit sebelum token habis
  var EXPIRY_SKEW_MS = 60 * 1000;

  var opts = {};
  var gisReady = false;
  var expiryTimer = null;
  var refreshTimer = null;

  function decode(token) {
    try {
      var p = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      p += '='.repeat((4 - (p.length % 4)) % 4);
      var bytes = Uint8Array.from(atob(p), function (c) { return c.charCodeAt(0); });
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch (e) {
      return null;
    }
  }

  // Mengembalikan alasan penolakan, atau '' kalau token boleh dipakai.
  function problem(c) {
    if (!c) return 'Token login tidak terbaca. Coba masuk lagi.';
    if (c.aud !== CLIENT_ID || ISSUERS.indexOf(c.iss) === -1) return 'Token login tidak dikenali. Coba masuk lagi.';
    if (c.hd !== DOMAIN || !c.email_verified || !/@smartick\.id$/i.test(c.email || '')) {
      return 'Akun ' + (c.email || 'ini') + ' tidak bisa dipakai. Masuk dengan akun Google @smartick.id.';
    }
    if (c.exp * 1000 <= Date.now() + EXPIRY_SKEW_MS) return 'Sesi sudah berakhir. Masuk lagi.';
    return '';
  }

  function readStored() {
    try {
      var t = sessionStorage.getItem(KEY);
      if (!t) return null;
      var c = decode(t);
      if (problem(c)) { sessionStorage.removeItem(KEY); return null; }
      return { token: t, claims: c };
    } catch (e) {
      return null;
    }
  }

  function toUser(c) {
    return { email: c.email, name: c.name || c.email.split('@')[0], picture: c.picture || '', exp: c.exp };
  }

  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {}
  }

  function showError(msg) {
    var el = opts.errorEl && document.getElementById(opts.errorEl);
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function schedule(c) {
    clearTimeout(expiryTimer);
    clearTimeout(refreshTimer);
    var left = c.exp * 1000 - Date.now();
    refreshTimer = setTimeout(function () {
      // Kalau pengguna sudah pernah setuju, Google memberi token baru tanpa klik.
      if (gisReady) { try { google.accounts.id.prompt(); } catch (e) {} }
    }, Math.max(0, left - REFRESH_BEFORE_MS));
    expiryTimer = setTimeout(function () {
      if (readStored()) return; // sudah diperpanjang
      lock('Sesi sudah berakhir. Masuk lagi untuk melanjutkan.');
    }, Math.max(0, left - EXPIRY_SKEW_MS));
  }

  function unlock(s) {
    showError('');
    schedule(s.claims);
    var u = toUser(s.claims);
    if (opts.onSignIn) opts.onSignIn(u);
    emit('smartick-auth', u);
  }

  function lock(msg) {
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    clearTimeout(expiryTimer);
    clearTimeout(refreshTimer);
    if (opts.onSignOut) opts.onSignOut();
    emit('smartick-auth-signout');
    showError(msg || '');
    renderButton();
  }

  function onCredential(resp) {
    var c = decode(resp && resp.credential);
    var why = problem(c);
    if (why) { lock(why); return; }
    try { sessionStorage.setItem(KEY, resp.credential); } catch (e) {}
    unlock({ token: resp.credential, claims: c });
  }

  function renderButton() {
    var el = opts.buttonEl && document.getElementById(opts.buttonEl);
    if (!el || !gisReady) return;
    el.innerHTML = '';
    google.accounts.id.renderButton(el, {
      type: 'standard', theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'filled_black' : 'outline', size: 'large', shape: 'pill',
      text: 'signin_with', logo_alignment: 'left', width: 280
    });
  }

  // Tombol Google ikut tema terang/gelap (assets/theme.js).
  window.addEventListener('smartick-theme', function () {
    if (document.documentElement.classList.contains('auth-pending')) renderButton();
  });

  function loadGis() {
    if (document.getElementById('gsi-client')) return;
    var s = document.createElement('script');
    s.id = 'gsi-client';
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = function () {
      google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: onCredential,
        hd: DOMAIN,
        auto_select: true,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true,
        itp_support: true
      });
      gisReady = true;
      if (!readStored()) { renderButton(); google.accounts.id.prompt(); }
    };
    s.onerror = function () {
      showError('Tombol login Google gagal dimuat. Cek koneksi atau pemblokir iklan, lalu muat ulang halaman.');
    };
    document.head.appendChild(s);
  }

  window.SmartickAuth = {
    CLIENT_ID: CLIENT_ID,
    // opts: { buttonEl, errorEl, onSignIn(user), onSignOut() }
    init: function (o) {
      opts = o || {};
      var s = readStored();
      if (s) unlock(s);
      else lock('');
      loadGis();
    },
    user: function () { var s = readStored(); return s ? toUser(s.claims) : null; },
    token: function () { var s = readStored(); return s ? s.token : ''; },
    signOut: function () {
      if (gisReady) { try { google.accounts.id.disableAutoSelect(); } catch (e) {} }
      lock('');
    }
  };
})();
