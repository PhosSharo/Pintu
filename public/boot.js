/*
 * Boot sinkron pra-CSS & pra-React untuk NERO (eksternal agar CSP script-src 'self' tanpa unsafe-inline).
 * 1. Redirect segera `www.neromoments.com` -> `https://neromoments.com`.
 * 2. Promosikan stylesheet Google Fonts non-blocking tanpa handler inline `onload`.
 * 3. Pada rute Undangan Digital, kunci latar gading hangat `#FAF7F4`.
 * 4. Pada aplikasi utama & Portal Pengantin, terapkan preferensi tema sebelum cat pertama.
 */
(function () {
  try {
    var host = (location.hostname || '').toLowerCase().replace(/\.$/, '');
    if (host === 'www.neromoments.com') {
      location.replace('https://neromoments.com' + location.pathname + location.search + location.hash);
      return;
    }

    var fontLink = document.getElementById('nero-google-fonts');
    if (fontLink) {
      if (fontLink.sheet) {
        fontLink.media = 'all';
      } else {
        fontLink.addEventListener(
          'load',
          function () {
            fontLink.media = 'all';
          },
          { once: true },
        );
      }
    }

    var root = document.documentElement;
    var path = (location.pathname || '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
    var inviteRe = /^\/(?:[^/]+\/)?(?:[^/]+\/)?i\/[^/]+$/i;
    var hashPath = (location.hash || '')
      .replace(/^#/, '')
      .split('?')[0]
      .replace(/\/{2,}/g, '/')
      .replace(/\/+$/, '');
    var isInvite =
      inviteRe.test(path) ||
      ((path === '/' || path === '/index.html') && Boolean(hashPath) && inviteRe.test(hashPath));

    var meta = document.querySelector('meta[name="theme-color"]');

    if (isInvite) {
      root.dataset.route = 'invitation';
      root.dataset.theme = 'light';
      root.style.backgroundColor = '#FAF7F4';
      root.style.colorScheme = 'light';
      if (meta) meta.setAttribute('content', '#FAF7F4');
      document.title = 'Undangan Digital — NERO';
      return;
    }

    var raw = localStorage.getItem('nero:theme:v1');
    if (raw === 'system') {
      localStorage.setItem('nero:theme:v1', 'light');
    }
    var dark = raw === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    root.style.backgroundColor = dark ? '#111413' : '#FAF7F4';
    root.style.colorScheme = dark ? 'dark' : 'light';
    if (meta) meta.setAttribute('content', dark ? '#111413' : '#4E8A6E');
  } catch (e) {}
})();
