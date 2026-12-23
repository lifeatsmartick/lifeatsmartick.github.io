/* Life at Smartick Indonesia: perilaku halaman utama (index.html).
 * Routing per halaman lewat hash (#cuti), sidebar, pencarian, link eksternal, login.
 */
(function () {
  'use strict';

  var DEFAULT_PAGE = 'beranda';
  var $ = function (id) { return document.getElementById(id); };
  var pendingTarget = null; // elemen yang dituju dari hasil pencarian

  /* ─── Routing berbasis hash: tiap halaman punya URL sendiri (mis. #cuti) ─── */
  function currentSlug() {
    var s = decodeURIComponent((location.hash || '').replace(/^#\/?/, ''));
    return $('page-' + s) ? s : DEFAULT_PAGE;
  }

  function render(moveFocus) {
    var slug = currentSlug();
    var page = $('page-' + slug);
    document.querySelectorAll('.page').forEach(function (p) { p.classList.toggle('active', p === page); });
    document.querySelectorAll('.nav-item[data-page]').forEach(function (n) {
      var on = n.getAttribute('data-page') === slug;
      n.classList.toggle('active', on);
      if (on) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
    });
    var title = page.getAttribute('data-title') || 'Beranda';
    $('breadcrumb-current').textContent = title;
    document.title = (slug === DEFAULT_PAGE ? '' : title + ' · ') + 'Life at Smartick Indonesia';
    closeSidebar();

    if (pendingTarget && page.contains(pendingTarget)) {
      var t = pendingTarget;
      pendingTarget = null;
      t.scrollIntoView({ block: 'start' });
      t.classList.add('search-hit');
      setTimeout(function () { t.classList.remove('search-hit'); }, 2200);
      focusQuietly(t);
      return;
    }
    window.scrollTo(0, 0);
    // pembaca layar dan pengguna keyboard langsung berada di judul halaman baru
    if (moveFocus) focusQuietly(page.querySelector('h1, h2'));
  }

  function focusQuietly(el) {
    if (!el) return;
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  }

  window.addEventListener('hashchange', function () { render(true); });

  /* ─── Sidebar (drawer di layar kecil) ─── */
  function openSidebar() {
    $('sidebar').classList.add('open');
    $('sidebar-backdrop').hidden = false;
    $('menu-toggle').setAttribute('aria-expanded', 'true');
    document.body.classList.add('no-scroll');
  }
  function closeSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').hidden = true;
    $('menu-toggle').setAttribute('aria-expanded', 'false');
    document.body.classList.remove('no-scroll');
  }

  /* ─── Pencarian: kartu di beranda + seluruh isi SOP ─── */
  var norm = function (s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  };
  var INDEX = null;

  /* Isi tiap halaman (kecuali beranda) dipecah per bagian: judul bagian + teksnya. */
  function buildIndex() {
    INDEX = [];
    document.querySelectorAll('.page').forEach(function (page) {
      var slug = page.id.replace(/^page-/, '');
      if (slug === DEFAULT_PAGE) return;
      var pageTitle = page.getAttribute('data-title') || slug;
      var cur = null;
      var start = function (heading, label) {
        cur = { slug: slug, page: pageTitle, section: label, el: heading, text: '' };
        INDEX.push(cur);
      };
      start(page.querySelector('h2') || page, pageTitle);
      var walker = document.createTreeWalker(page, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      var n;
      while ((n = walker.nextNode())) {
        if (n.nodeType === 1) {
          if (/^H[34]$/.test(n.tagName)) start(n, n.textContent.trim());
          else if (cur.text && !/^(B|STRONG|EM|I|CODE|MARK)$/.test(n.tagName)) cur.text += ' '; // batas sel/baris
          continue;
        }
        if (n.parentElement && n.parentElement.closest('script, style, [aria-hidden="true"]')) continue;
        var t = n.nodeValue.replace(/\s+/g, ' ');
        if (t.trim()) cur.text += t;
      }
    });
    INDEX.forEach(function (e) { e.text = e.text.replace(/\s+/g, ' ').trim(); e.hay = norm(e.section + ' ' + e.text); });
  }

  function snippet(text, words) {
    var low = norm(text), at = -1;
    words.forEach(function (w) { var i = low.indexOf(w); if (i > -1 && (at < 0 || i < at)) at = i; });
    var from = Math.max(0, at - 60), to = Math.min(text.length, (at < 0 ? 0 : at) + 140);
    var out = (from > 0 ? '…' : '') + text.slice(from, to) + (to < text.length ? '…' : '');
    // tandai kata yang cocok; normalize() bisa menggeser posisi, jadi cocokkan pada teks yang tampil
    var esc = function (s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
    var html = esc(out);
    words.forEach(function (w) {
      if (w.length < 2) return;
      html = html.replace(new RegExp('(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>');
    });
    return html;
  }

  function search(q) {
    var words = norm(q).trim().split(' ').filter(Boolean);
    var any = false;

    document.querySelectorAll('#sop-directory .dir-group').forEach(function (g) {
      var shown = 0;
      g.querySelectorAll('.card').forEach(function (c) {
        var hay = norm(c.textContent + ' ' + (c.getAttribute('data-keywords') || ''));
        var ok = words.every(function (w) { return hay.indexOf(w) !== -1; });
        c.hidden = !ok;
        if (ok) shown++;
      });
      g.hidden = shown === 0;
      if (shown) any = true;
    });

    var box = $('search-results'), list = $('search-results-list');
    list.innerHTML = '';
    if (!words.length) { box.hidden = true; $('search-empty').hidden = true; return; }
    if (!INDEX) buildIndex();
    var hits = INDEX.filter(function (e) { return words.every(function (w) { return e.hay.indexOf(w) !== -1; }); })
      .map(function (e) { return { e: e, score: words.filter(function (w) { return norm(e.section).indexOf(w) !== -1; }).length }; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, 8);
    hits.forEach(function (h) {
      var li = document.createElement('li');
      var a = document.createElement('a');
      a.href = '#' + h.e.slug;
      a.innerHTML = '<span class="sr-where"></span><span class="sr-snip">' + snippet(h.e.text || h.e.section, words) + '</span>';
      a.querySelector('.sr-where').textContent = h.e.page + (h.e.section !== h.e.page ? ' › ' + h.e.section : '');
      a.addEventListener('click', function () {
        pendingTarget = h.e.el;
        if (currentSlug() === h.e.slug) render(false); // hash tidak berubah, jadi panggil langsung
      });
      li.appendChild(a);
      list.appendChild(li);
    });
    box.hidden = hits.length === 0;
    $('search-empty').hidden = any || hits.length > 0;
  }

  /* ─── Link eksternal dari assets/links.js ─── */
  function wireLinks() {
    var L = window.SMK_LINKS || {};
    document.querySelectorAll('a[data-link]').forEach(function (a) {
      var url = L[a.getAttribute('data-link')];
      if (!url) { a.removeAttribute('href'); a.title = 'Link belum diatur di assets/links.js'; return; }
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
    });
  }

  /* ─── Tabel jadi kartu di layar kecil: label kolom ditempel ke tiap sel ─── */
  function labelTables() {
    document.querySelectorAll('.info-table').forEach(function (t) {
      var heads = Array.prototype.map.call(t.querySelectorAll('thead th'), function (th) { return th.textContent; });
      t.querySelectorAll('tbody tr').forEach(function (tr) {
        Array.prototype.forEach.call(tr.children, function (td, i) { if (heads[i]) td.setAttribute('data-label', heads[i]); });
      });
    });
  }

  /* ─── Mulai ─── */
  function init() {
    $('menu-toggle').addEventListener('click', function () {
      if ($('sidebar').classList.contains('open')) closeSidebar(); else openSidebar();
    });
    $('sidebar-close').addEventListener('click', closeSidebar);
    $('sidebar-backdrop').addEventListener('click', closeSidebar);
    $('auth-logout').addEventListener('click', function () { SmartickAuth.signOut(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSidebar(); });
    document.querySelectorAll('.sidebar a').forEach(function (a) { a.addEventListener('click', closeSidebar); });
    $('sop-search').addEventListener('input', function (e) { search(e.target.value); });

    wireLinks();
    labelTables();

    try { sessionStorage.removeItem('lifeatsmartick_auth'); } catch (e) {} // sisa login password lama

    SmartickAuth.init({
      buttonEl: 'gsi-btn',
      errorEl: 'login-error',
      onSignIn: function (u) {
        document.documentElement.classList.remove('auth-pending');
        var el = $('auth-user');
        el.textContent = u.name;
        el.title = u.email;
        render(false);
      },
      onSignOut: function () {
        document.documentElement.classList.add('auth-pending');
        window.scrollTo(0, 0);
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
