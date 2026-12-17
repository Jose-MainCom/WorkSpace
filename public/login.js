(() => {
  const $ = (id) => document.getElementById(id);
  const msg = (text, err = false) => { $('msg').textContent = text; $('msg').className = `site-msg${err ? ' err' : ''}`; };

  document.querySelectorAll('.tabs .toggle').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.tabs .toggle').forEach((x) => x.classList.toggle('on', x === b));
      $('loginForm').hidden = b.dataset.tab !== 'login';
      $('registerForm').hidden = b.dataset.tab !== 'register';
      if ($('authTitle')) $('authTitle').textContent = b.dataset.tab === 'register' ? 'Request access' : 'Welcome back';
      msg('');
    };
  });

  async function post(path, body) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // Only same-site paths are allowed as the place to go after login.
  const next = new URLSearchParams(location.search).get('next');
  // ("/\\evil.com" counts as another site in browsers, so backslashes are refused too.)
  const target = next && /^\/(?![/\\])/.test(next) && !next.includes('\\') ? next : '/app.html';

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg('Logging in…');
    try {
      await post('/api/auth/login', { email: $('lEmail').value, password: $('lPass').value });
      location.href = target;
    } catch (err) { msg(err.message, true); }
  });

  $('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg('Sending…');
    try {
      const d = await post('/api/auth/register', {
        name: $('rName').value, email: $('rEmail').value, company: $('rCompany').value,
        note: $('rNote').value, password: $('rPass').value, agree: $('rAgree').checked,
      });
      $('registerForm').reset();
      msg(d.message);
    } catch (err) { msg(err.message, true); }
  });

  // Sign in with Google (when the server has it set up), and messages it sends back here
  $('googleBtn').href = `/api/auth/google/start?mode=login&next=${encodeURIComponent(target)}`;
  fetch('/api/auth/providers').then((r) => r.json()).then((p) => { $('googleBox').hidden = !p.google; }).catch(() => {});
  const params = new URLSearchParams(location.search);
  if (params.get('error')) msg(params.get('error'), true);
  else if (params.get('notice')) msg(params.get('notice'));
  if (params.get('error') || params.get('notice')) {
    params.delete('error');
    params.delete('notice');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}`);
  }

  // Already logged in? Go straight in.
  fetch('/api/me').then((r) => { if (r.ok) location.href = target; }).catch(() => {});
})();
