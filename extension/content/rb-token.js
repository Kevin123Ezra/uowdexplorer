// Copies Resource Booker's sign-in token into the extension so the dashboard
// can search rooms. Runs only on resourcebooker.uowdubai.ac.ae (also inside
// the extension's hidden sign-in frame).
(() => {
  let last = null;
  function grab() {
    const raw = localStorage.getItem('scientia-session-authorization') || sessionStorage.getItem('scientia-session-authorization');
    if (!raw || raw === last) return !!raw;
    try {
      const j = JSON.parse(raw);
      if (!j.access_token) return false;
      last = raw;
      chrome.runtime.sendMessage({ cmd: 'rbToken', token: j.access_token, expiresIn: j.expires_in });
      return true;
    } catch { return false; }
  }

  // In the hidden sign-in frame, press the site's own LOG IN button if the
  // landing page shows instead of going straight to Microsoft.
  if (window.name === 'uowd-autologin') {
    let tries = 0;
    const t = setInterval(() => {
      if (grab() || ++tries > 20) { clearInterval(t); return; }
      const btn = [...document.querySelectorAll('a,button')].find((e) => /^\s*log\s*in\s*$/i.test(e.textContent));
      if (btn && tries % 4 === 1) btn.click();
    }, 1000);
  }

  grab();
  setInterval(grab, 15000);
})();
