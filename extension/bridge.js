// Job Collector Autofill: the link between the Job Collector page and the extension, for 🤖 automatic applying.
// Registered (background.js) only for the Job Collector address set in Options, so no other site can talk to the
// extension. The page posts { jc: 'to-ext', id, cmd, data }; answers and run updates come back as { jc: 'from-ext' }.

(() => {
  if (globalThis.__jcBridge) return;
  globalThis.__jcBridge = true;
  document.documentElement.dataset.jcAutofill = chrome.runtime.getManifest().version;
  let port = null;
  const connect = () => {
    port = chrome.runtime.connect({ name: 'jc-bridge' });
    port.onMessage.addListener((msg) => window.postMessage({ ...msg, jc: 'from-ext' }, location.origin));
    port.onDisconnect.addListener(() => { port = null; });
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.jc !== 'to-ext') return;
    if (!port) connect();
    try { port.postMessage(e.data); } catch { connect(); port.postMessage(e.data); }
  });
})();
