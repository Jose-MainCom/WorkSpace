// Shared top navigation for logged-in pages. Redirects to the login page when not logged in.
// Exposes window.currentUser (a promise of the user object).
window.currentUser = (async () => {
  const res = await fetch('/api/me').catch(() => null);
  if (!res || res.status === 401) {
    location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`;
    return new Promise(() => {}); // never resolves; page is leaving
  }
  const { user } = await res.json();
  const nav = document.getElementById('nav');
  if (nav) {
    const here = location.pathname;
    const link = (href, text) => `<a href="${href}" class="${here === href.split('#')[0] ? 'active' : ''}">${text}</a>`;
    nav.innerHTML = `${link('/app.html', 'Profiles &amp; queue')}${link('/', 'Search')}${user.role === 'admin' ? link('/app.html#admin', 'Admin') : ''}${link('/app.html#account', 'Account')}<button type="button" id="logout" class="linkish">Log out</button>`;
    document.getElementById('logout').onclick = async () => {
      await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      location.href = '/login.html';
    };
  }
  return user;
})();
