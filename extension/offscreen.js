import { refreshAll } from './lib/refresh.js';
import { login } from './lib/autologin.js';

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.target !== 'offscreen') return false;
  const job = msg.cmd === 'refresh' ? refreshAll(msg.sites, msg.ctx)
    : msg.cmd === 'login' ? login(msg.site, msg.ctx).then((ok) => ({ ok }))
      : null;
  if (!job) return false;
  job.then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true;
});
