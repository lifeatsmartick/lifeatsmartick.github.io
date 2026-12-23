/* Smartick Indonesia: tema terang/gelap untuk semua halaman portal.
   Muat di <head> TANPA defer supaya tidak berkedip:
     <script src="/assets/theme.js"></script>
   - Default mengikuti pengaturan perangkat (prefers-color-scheme).
   - Tombol [data-theme-toggle] mengganti tema; pilihan disimpan di localStorage.
   - <html data-theme="light|dark"> selalu terpasang, jadi CSS cukup memakai
     :root[data-theme="dark"]. Event "smartick-theme" dikirim saat tema berubah. */
(function () {
  var KEY = 'smk_theme';
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function resolved() {
    var s = saved();
    if (s === 'light' || s === 'dark') return s;
    return mq && mq.matches ? 'dark' : 'light';
  }
  function apply(theme, animate) {
    if (animate) {
      root.classList.add('smk-theme-anim');
      setTimeout(function () { root.classList.remove('smk-theme-anim'); }, 300);
    }
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#151F29' : '#FFFFFF');
    syncButtons();
    try { window.dispatchEvent(new CustomEvent('smartick-theme', { detail: { theme: theme } })); } catch (e) {}
  }

  var SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
  var MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function syncButtons() {
    var dark = root.getAttribute('data-theme') === 'dark';
    var btns = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      b.innerHTML = dark ? SUN : MOON;
      var label = dark ? 'Ganti ke mode terang' : 'Ganti ke mode gelap';
      b.setAttribute('aria-label', label);
      b.setAttribute('title', label);
      b.setAttribute('aria-pressed', dark ? 'true' : 'false');
    }
  }
  function toggle() {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next, true);
  }

  apply(resolved(), false);
  if (mq) {
    var onChange = function () { if (!saved()) apply(resolved(), true); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  window.addEventListener('storage', function (e) { if (e.key === KEY) apply(resolved(), true); });
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-theme-toggle]');
    if (t) { e.preventDefault(); toggle(); }
  });
  document.addEventListener('DOMContentLoaded', syncButtons);

  window.SmartickTheme = { get: function () { return root.getAttribute('data-theme'); }, toggle: toggle };
})();
