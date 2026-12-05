// Applies saved theme and text size before first paint (no flash). External file, so a strict CSP
// without 'unsafe-inline' keeps working. Keys must match src/prefs/theme.ts and src/prefs/textSize.ts.
(function () {
  try {
    var root = document.documentElement;
    var theme = localStorage.getItem('cookbook.theme');
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
    var size = Number(localStorage.getItem('cookbook.textSize'));
    if ([87.5, 100, 112.5, 125, 150].indexOf(size) !== -1) root.style.fontSize = size + '%';
  } catch (e) {
    /* storage blocked: defaults apply */
  }
})();
