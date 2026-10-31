// The single HTML page served by the login server. No external resources:
// the CSP allows only this page's own nonce-tagged script and style.

export function renderLoginPage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Log in to Telegram</title>
<style nonce="${nonce}">
  :root { --bg: #f5f6f8; --card: #fff; --text: #1d2125; --muted: #5f6b76; --accent: #2a8bd8; --error: #c62828; --border: #d9dde2; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #16191c; --card: #1f2327; --text: #e8eaed; --muted: #9aa3ab; --accent: #5aa9e8; --error: #ef7b7b; --border: #343a40; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text);
         font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 16px; }
  main { width: 100%; max-width: 420px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 28px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { margin: 8px 0; color: var(--muted); }
  .qr { display: grid; place-items: center; margin: 16px auto; width: 240px; height: 240px; background: #fff; border-radius: 8px; padding: 8px; }
  .qr svg { width: 100%; height: 100%; }
  ol { color: var(--muted); padding-left: 20px; margin: 8px 0 16px; }
  label { display: block; font-weight: 600; margin: 16px 0 6px; }
  input { width: 100%; padding: 10px 12px; font-size: 16px; border: 1px solid var(--border); border-radius: 8px; background: transparent; color: var(--text); }
  button { margin-top: 16px; width: 100%; padding: 10px 12px; font-size: 16px; font-weight: 600; border: 0; border-radius: 8px;
           background: var(--accent); color: #fff; cursor: pointer; }
  button[disabled] { opacity: .6; cursor: default; }
  .link { background: none; color: var(--accent); font-weight: 500; padding: 4px; }
  .secondary { background: transparent; color: var(--accent); border: 1px solid var(--accent); }
  h2 { font-size: 17px; margin: 20px 0 0; text-align: center; }
  .muted { font-size: 14px; }
  .error { color: var(--error); margin-top: 12px; }
  .note { font-size: 13px; border-top: 1px solid var(--border); margin-top: 24px; padding-top: 12px; }
  [hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <h1>Log in to Telegram</h1>
  <p>Unofficial Telegram Client for Claude. This page runs on your computer only.</p>

  <section id="qr" hidden>
    <h2>Scan with your phone</h2>
    <div class="qr" id="qr-image" aria-label="Login QR code"><p>Loading…</p></div>
    <ol>
      <li>Open Telegram on your phone</li>
      <li>Go to <strong>Settings → Devices → Link Desktop Device</strong></li>
      <li>Point your phone at this code</li>
    </ol>
    <p class="muted">The code refreshes automatically. This page continues on its own once you've scanned it.</p>
    <button class="secondary" id="to-phone" type="button">Log in with phone number instead</button>
  </section>

  <form id="phone" hidden>
    <label for="phone-input">Phone number</label>
    <input id="phone-input" type="tel" autocomplete="tel" placeholder="+44 7700 900123" required>
    <button type="submit">Send code</button>
    <button class="secondary" id="to-qr" type="button">Scan a QR code instead</button>
  </form>

  <form id="code" hidden>
    <p id="code-via"></p>
    <label for="code-input">Login code</label>
    <input id="code-input" inputmode="numeric" autocomplete="one-time-code" required>
    <button type="submit">Log in</button>
  </form>

  <form id="password" hidden>
    <p>Your account has two-step verification enabled.</p>
    <label for="password-input">Password</label>
    <input id="password-input" type="password" autocomplete="current-password" required>
    <p id="hint"></p>
    <button type="submit">Log in</button>
  </form>

  <section id="done" hidden>
    <p><strong id="account"></strong> is logged in.</p>
    <p>You can close this tab and return to Claude.</p>
  </section>

  <section id="expired" hidden>
    <p>This login link has expired. Ask Claude to log in to Telegram again.</p>
  </section>

  <p class="error" id="error" role="alert" hidden></p>

  <p class="note">Your phone number, login code and password go only from this page to Telegram. Claude never sees them.</p>
</main>
<script nonce="${nonce}">
  const base = location.pathname.replace(/\\/$/, '');
  const $ = (id) => document.getElementById(id);
  const stages = ['qr', 'phone', 'code', 'password', 'done', 'expired'];
  let current = null;
  let busy = false;

  function render(s) {
    if (s.stage !== current) {
      for (const st of stages) $(st).hidden = st !== s.stage;
      current = s.stage;
      const input = { phone: 'phone-input', code: 'code-input', password: 'password-input' }[s.stage];
      if (input) $(input).focus();
    }
    if (s.stage === 'qr' && s.qrSvg) $('qr-image').innerHTML = s.qrSvg;
    if (s.stage === 'code') $('code-via').textContent = 'We sent a code via ' + (s.codeSentVia || 'Telegram') + '.';
    if (s.stage === 'password') $('hint').textContent = s.passwordHint ? 'Hint: ' + s.passwordHint : '';
    if (s.stage === 'done') $('account').textContent = s.account || 'Your account';
    $('error').hidden = !s.error;
    $('error').textContent = s.error || '';
  }

  async function post(action, body) {
    if (busy) return;
    busy = true;
    for (const b of document.querySelectorAll('button')) b.disabled = true;
    try {
      const res = await fetch(base + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
      render(await res.json());
    } catch (e) {
      render({ stage: current, error: 'Lost connection to the login helper. Ask Claude to log in again.' });
    } finally {
      busy = false;
      for (const b of document.querySelectorAll('button')) b.disabled = false;
    }
  }

  async function poll() {
    if (current === 'done' || current === 'expired') return;
    try {
      const res = await fetch(base + '/state', { cache: 'no-store' });
      if (!busy) render(await res.json());
    } catch (e) {
      render({ stage: 'expired' });
      return;
    }
    setTimeout(poll, 1500);
  }

  $('to-phone').addEventListener('click', () => post('/use-phone'));
  $('to-qr').addEventListener('click', () => post('/use-qr'));
  $('phone').addEventListener('submit', (e) => { e.preventDefault(); post('/phone', { phone: $('phone-input').value }); });
  $('code').addEventListener('submit', (e) => { e.preventDefault(); post('/code', { code: $('code-input').value }); });
  $('password').addEventListener('submit', (e) => {
    e.preventDefault();
    const password = $('password-input').value;
    $('password-input').value = '';
    post('/password', { password });
  });
  poll();
</script>
</body>
</html>`
}
