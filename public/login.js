// Show/hide the password on the sign-in page.
(() => {
  const pw = document.getElementById('pw'), eye = document.getElementById('eye'), box = document.getElementById('pwbox');
  if (!pw || !eye) return;
  eye.addEventListener('click', () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    box.classList.toggle('shown', show);
    eye.setAttribute('aria-pressed', String(show));
    eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    pw.focus({ preventScroll: true });
    try { const n = pw.value.length; pw.setSelectionRange(n, n); } catch {}
  });
  // hide it again before sending, so the browser's password manager still recognises a password field
  pw.form.addEventListener('submit', () => { pw.type = 'password'; });
})();
