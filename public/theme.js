// Applies the saved theme (Sidebar → Theme: System / Light / Dark) before the page paints. Loaded in <head>.
(() => {
  try {
    const t = localStorage.getItem('jc.theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch { /* storage off: the system setting applies */ }
})();
