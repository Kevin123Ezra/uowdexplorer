// Remembers your SOLS entry link (it carries a checksum the app can't build
// itself). Runs only on solss.uow.edu.au/sid/.
(() => {
  const u = new URL(location.href);
  if (/sols_app_entry\.call_main/i.test(u.pathname) && u.searchParams.get('p_cs') && u.searchParams.get('p_student_number')) {
    chrome.runtime.sendMessage({ cmd: 'solsEntry', url: u.href });
  }
})();
