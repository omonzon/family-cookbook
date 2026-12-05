// Shows a notice instead of a blank page when the browser is too old to run the app.
// The build needs a browser of Safari 16.4's age (an iPad Air 1 on iOS 12 draws nothing at all).
// External, classic and plain ES5 on purpose: the CSP forbids inline scripts, and the browsers this
// is for cannot parse anything newer. It loads before the module script (index.html), runs no code
// from strings and writes no markup or style attribute as text: the notice is built from DOM calls
// and styled through the CSSOM (element.style), which the CSP (style-src 'self') allows. scripts/browser-check.test.ts runs
// this file against fake windows; e2e/csp.spec.ts runs it in a browser.
(function () {
  'use strict';

  var MESSAGE = 'הדפדפן במכשיר הזה ישן מדי כדי להפעיל את ספר המתכונים. נסו לפתוח אותו מטלפון או ממחשב עם דפדפן עדכני.';
  var TITLE = 'ספר המתכונים של המשפחה';

  /** Feature tests that Safari 16.4 (and any browser of that age) passes and Safari 12 fails. */
  function supported(win) {
    try {
      if (typeof win.Array.prototype.at !== 'function') return false; // Safari 15.4
      if (typeof win.Object.hasOwn !== 'function') return false; // Safari 15.4
      if (typeof win.structuredClone !== 'function') return false; // Safari 15.4
      new win.RegExp('(?<=a)b'); // lookbehind: Safari 16.4 (a SyntaxError before it)
    } catch (e) {
      return false;
    }
    return true;
  }

  var shown = false;

  function show(win, doc) {
    if (shown) return;
    var body = doc.body;
    if (!body) return;
    shown = true;

    var dark = false;
    try {
      dark = !!(win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (e) {
      dark = false;
    }

    while (body.firstChild) body.removeChild(body.firstChild);

    var page = body.style;
    page.margin = '0';
    page.minHeight = '100vh';
    page.display = 'flex';
    page.alignItems = 'center';
    page.justifyContent = 'center';
    page.backgroundColor = dark ? '#1e1a17' : '#fbf6ec';
    page.color = dark ? '#f3ebe0' : '#2b2118';
    page.fontFamily = '-apple-system, "Helvetica Neue", Arial, sans-serif';

    var box = doc.createElement('div');
    box.setAttribute('data-browser-too-old', '');
    box.setAttribute('dir', 'rtl');
    box.setAttribute('lang', 'he');
    box.style.maxWidth = '480px';
    box.style.boxSizing = 'border-box';
    box.style.padding = '24px';
    box.style.textAlign = 'center';

    var title = doc.createElement('h1');
    title.style.margin = '0 0 12px';
    title.style.fontSize = '28px';
    title.style.lineHeight = '1.3';
    title.appendChild(doc.createTextNode(TITLE));

    var text = doc.createElement('p');
    text.style.margin = '0';
    text.style.fontSize = '22px';
    text.style.lineHeight = '1.6';
    text.appendChild(doc.createTextNode(MESSAGE));

    box.appendChild(title);
    box.appendChild(text);
    body.appendChild(box);
  }

  if (!supported(window)) {
    show(window, document);
    return;
  }

  // A backstop for a browser the tests above let through whose bundle still does not parse: a SyntaxError
  // while the app has drawn nothing. Any other error, or any error once the app is on the screen, is not ours.
  // Disarmed as soon as the entry module runs (src/main.tsx sets data-app-started on <html>): a bundle that
  // runs has parsed, and a later SyntaxError (JSON.parse, new RegExp on input) is an ordinary runtime error.
  window.addEventListener('error', function (e) {
    var err = e && e.error;
    if (!err || err.name !== 'SyntaxError') return;
    if (document.documentElement.hasAttribute('data-app-started')) return;
    var root = document.getElementById('root');
    if (!root || root.firstChild) return;
    show(window, document);
  });
})();
