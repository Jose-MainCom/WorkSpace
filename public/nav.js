// App shell for logged-in pages: the sidebar (workflow steps), the mobile menu and the badge counts.
// Redirects to the login page when not logged in. Exposes window.currentUser (a promise of the user object)
// and window.refreshNavCounts() (call after changing the queue).
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Which sidebar entry a URL belongs to.
  function navKey() {
    if (location.pathname !== '/app.html') return location.pathname === '/' || location.pathname === '/index.html' ? 'search' : '';
    const view = location.hash.slice(1).split('/')[0] || 'overview';
    return { edit: 'profiles' }[view] || view;
  }

  function render(user) {
    const nav = document.getElementById('nav');
    if (!nav) return;
    const item = (key, href, label, lead) => `<a class="side-link" data-key="${key}" href="${href}">${lead}<span>${label}</span><span class="count" data-count="${key}" hidden></span></a>`;
    const num = (n) => `<span class="num">${n}</span>`;
    const ico = (c) => `<span class="ico" aria-hidden="true">${c}</span>`;
    nav.innerHTML = `
      <a class="brand" href="/app.html#overview"><span class="logo">JC</span><span>Job Collector</span></a>
      ${item('overview', '/app.html#overview', 'Overview', ico('▦'))}
      <div class="side-group">Workflow</div>
      ${item('profiles', '/app.html#profiles', 'Profiles &amp; resume', num(1))}
      ${item('search', '/', 'Find jobs', num(2))}
      ${item('queue', '/app.html#queue', 'Review &amp; apply', num(3))}
      ${item('pipeline', '/app.html#pipeline', 'Track applications', num(4))}
      <div class="side-group">Settings</div>
      ${item('tailor', '/app.html#tailor', 'Tailor (AI)', ico('✨'))}
      ${item('shared', '/app.html#shared', 'JobLink Shared', ico('🔗'))}
      ${item('account', '/app.html#account', 'Gmail &amp; account', ico('⚙'))}
      ${user.role === 'admin' ? item('admin', '/app.html#admin', 'Admin', ico('◆')) : ''}
      <div class="side-user">
        <div class="who">${esc(user.name)}${user.role === 'admin' ? '<span class="role-tag">admin</span>' : ''}</div>
        <div class="mail">${esc(user.email)}</div>
        <button type="button" id="logout" class="linkish">Log out</button>
        <div class="theme-switch" role="group" aria-label="Theme">
          <button type="button" data-theme-pick="system">System</button><button type="button" data-theme-pick="light">Light</button><button type="button" data-theme-pick="dark">Dark</button>
        </div>
      </div>`;
    themeButtons();
    nav.querySelector('.theme-switch').addEventListener('click', (e) => {
      const b = e.target.closest('[data-theme-pick]');
      if (b) setTheme(b.dataset.themePick);
    });
    document.getElementById('logout').onclick = async () => {
      await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      location.href = '/login.html';
    };
    nav.addEventListener('click', (e) => { if (e.target.closest('a')) document.body.classList.remove('nav-open'); });
    const menu = document.getElementById('menuBtn');
    if (menu) menu.onclick = () => document.body.classList.toggle('nav-open');
    document.addEventListener('click', (e) => {
      if (document.body.classList.contains('nav-open') && !e.target.closest('#nav, #menuBtn')) document.body.classList.remove('nav-open');
    });
    markActive();
    window.addEventListener('hashchange', markActive);
  }

  // Theme: System (the computer's light/dark setting), Light or Dark; theme.js applies it before the page paints
  function setTheme(t) {
    try { if (t === 'system') localStorage.removeItem('jc.theme'); else localStorage.setItem('jc.theme', t); } catch { /* not saved */ }
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
    themeButtons();
  }
  function themeButtons() {
    const now = document.documentElement.dataset.theme || 'system';
    document.querySelectorAll('[data-theme-pick]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themePick === now)));
  }

  // Long explanations: the first two lines, and "More" for the rest (the words stay in the page for search and screen readers)
  function clampHints(root = document) {
    for (const p of root.querySelectorAll('p.hint:not([data-clamped])')) {
      if (p.offsetParent === null) continue; // not shown yet (another view or tab): measured when it is
      p.dataset.clamped = '1';
      p.classList.add('clamp');
      if (p.scrollHeight <= p.clientHeight + 2) { p.classList.remove('clamp'); continue; } // fits in two lines
      const more = Object.assign(document.createElement('button'), { type: 'button', className: 'hint-more', textContent: 'More ▾' });
      more.setAttribute('aria-expanded', 'false');
      more.onclick = () => {
        const open = p.classList.toggle('clamp');
        more.textContent = open ? 'More ▾' : 'Less ▴';
        more.setAttribute('aria-expanded', String(!open));
      };
      p.after(more);
    }
  }
  window.JCUI = { clampHints, setTheme };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => clampHints());
  else clampHints();

  function markActive() {
    const key = navKey();
    document.querySelectorAll('#nav .side-link').forEach((a) => a.classList.toggle('active', a.dataset.key === key));
  }

  function setCount(key, n) {
    const el = document.querySelector(`#nav [data-count="${key}"]`);
    if (!el) return;
    el.textContent = n > 99 ? '99+' : String(n);
    el.hidden = !n;
  }

  window.refreshNavCounts = async (user) => {
    try {
      const { profiles } = await (await fetch('/api/profiles')).json();
      setCount('queue', profiles.reduce((n, p) => n + (p.counts?.new || 0), 0));
      setCount('pipeline', profiles.reduce((n, p) => n + (p.counts?.interview || 0) + (p.counts?.offer || 0), 0));
      // JobLink Shared: links shared since the last visit that fit one of the profiles
      fetch('/api/shared/summary').then((r) => r.json()).then((s) => setCount('shared', s.fitting || 0)).catch(() => {});
      if ((user || await window.currentUser).role === 'admin') {
        const o = await (await fetch('/api/admin/overview')).json();
        setCount('admin', o.users?.pending || 0);
      }
    } catch { /* badges are optional */ }
  };

  window.currentUser = (async () => {
    const res = await fetch('/api/me').catch(() => null);
    if (!res || res.status === 401) {
      location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
      return new Promise(() => {}); // never resolves; page is leaving
    }
    const { user } = await res.json();
    render(user);
    window.refreshNavCounts(user);
    return user;
  })();
})();
