const BLOCKED = /(^|\.)(linkedin|indeed|ziprecruiter|glassdoor|dice)\.com$/i;
const $ = (id) => document.getElementById(id);
$('opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = new URL(tab.url).hostname; } catch { /* chrome:// pages */ }
  const cfg = await chrome.runtime.sendMessage({ type: 'config' });
  if (!cfg.ok || !cfg.data.ready) {
    $('fill').disabled = true;
    $('msg').innerHTML = '<span class="bad">Set up the extension first:</span> open Options and enter your Job Collector address and API token.';
    return;
  }
  if (!host || BLOCKED.test(host)) {
    $('fill').disabled = true;
    $('msg').innerHTML = host ? '<span class="bad">This site forbids automated tools</span>, so it isn\'t filled. Use its own Easy Apply / saved profile, or open the company\'s own application form.' : 'Open a job application page first.';
    return;
  }
  $('fill').onclick = async () => {
    $('fill').disabled = true;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js', 'content.js'] });
      await chrome.tabs.sendMessage(tab.id, { type: 'jc-fill' }).catch(() => {});
      window.close();
    } catch (e) {
      $('msg').innerHTML = `<span class="bad">Can't fill this page:</span> ${e.message}`;
      $('fill').disabled = false;
    }
  };
})();
