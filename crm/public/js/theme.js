// Applies the saved colour theme before the page is drawn, so there is no flash.
// "auto" (or nothing saved) follows the device's light/dark setting.
(function () {
  var t = null;
  try { t = localStorage.getItem('oxiv-theme'); } catch (e) { /* storage blocked */ }
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
})();
