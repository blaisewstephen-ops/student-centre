(function () {
  var button = document.getElementById('download');
  var meta = document.getElementById('meta');

  function noRelease() {
    button.classList.add('is-disabled');
    button.removeAttribute('href');
    button.textContent = 'Coming soon';
    meta.textContent = 'The first release is on its way.';
  }

  fetch('/api/app-release/latest', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (data) {
      var rel = data && data.release;
      if (!rel) { noRelease(); return; }
      var mb = Math.max(1, Math.round(rel.fileSize / 1048576));
      meta.textContent = 'Version ' + rel.versionName + ' \u00b7 ' + mb + ' MB \u00b7 Android';
    })
    .catch(function () { /* keep the download button usable */ });
})();
