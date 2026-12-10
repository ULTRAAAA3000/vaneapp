/* Registers the service worker of the feed app (see /sw.js). Nothing happens where service workers are not supported. */
(function () {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () { /* the feed works the same without it */ });
  });
})();
