// Seguimiento de la landing: de dónde viene cada persona, qué secciones ve, cuánto mira de cada video,
// qué toca y si abre el pago. Lo manda a /api/ev; el panel (/panel) lo cruza con los pagos de Stripe.
// Al pago le agrega el visitante (client_reference_id = <etiqueta>__<visitante>) para saber quién pagó.
// Si el servidor tiene CLARITY_ID, también carga Microsoft Clarity (mapas de calor y grabaciones)
// con el mismo visitante, para buscar la grabación de alguien desde el panel.
(function () {
  if (navigator.webdriver || /bot|crawl|spider|preview|lighthouse/i.test(navigator.userAgent)) return;
  var CLARITY = '__CLARITY_ID__';
  var ls = {}, ss = {};
  try { ls = localStorage; } catch (e) {}
  try { ss = sessionStorage; } catch (e) {}
  var get = function (s, k) { try { return s.getItem(k); } catch (e) { return null; } };
  var set = function (s, k, v) { try { s.setItem(k, v); } catch (e) {} };
  var azar = function () { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); };

  var visitante = get(ls, 'seg-v') || azar(); set(ls, 'seg-v', visitante);
  var sesion = get(ss, 'seg-s') || azar(); set(ss, 'seg-s', sesion);

  // De dónde viene: utm, el referente y el navegador de cada app (Instagram no siempre manda referente)
  var q = new URLSearchParams(location.search), ua = navigator.userAgent;
  var ref = document.referrer;
  if (ref && new URL(ref).host === location.host) ref = get(ss, 'seg-ref') || '';
  else if (ref) set(ss, 'seg-ref', ref);
  var app = /Instagram/.test(ua) ? 'instagram' : /FBAN|FBAV|FB_IAB/.test(ua) ? 'facebook' : /musical_ly|BytedanceWebview|TikTok/i.test(ua) ? 'tiktok'
    : /WhatsApp/i.test(ua) ? 'whatsapp' : /LinkedInApp/.test(ua) ? 'linkedin' : /Telegram/i.test(ua) ? 'telegram' : '';
  var host = ref ? new URL(ref).host.replace(/^www\.|^l\.|^lm\.|^m\./g, '') : '';
  var alias = { ig: 'instagram', fb: 'facebook', tt: 'tiktok', yt: 'youtube', wa: 'whatsapp' };
  var utm = (q.get('utm_source') || q.get('ref') || q.get('fuente') || '').toLowerCase();
  var fuente = (alias[utm] || utm || app ||
    (/instagram/.test(host) ? 'instagram' : /facebook|fb\.com/.test(host) ? 'facebook' : /tiktok/.test(host) ? 'tiktok'
      : /youtube|youtu\.be/.test(host) ? 'youtube' : /t\.co$|twitter|x\.com/.test(host) ? 'x' : /google\./.test(host) ? 'google'
      : /whatsapp|wa\.me/.test(host) ? 'whatsapp' : /skool/.test(host) ? 'skool' : host) || 'directo').toLowerCase().slice(0, 40);
  var origen = { fuente: fuente, medio: q.get('utm_medium') || '', campana: q.get('utm_campaign') || '', contenido: q.get('utm_content') || '', referente: ref.slice(0, 300) };
  // la primera fuente queda guardada (como Skool, la que sirve para atribuir es la última antes de pagar)
  if (!get(ls, 'seg-primera')) set(ls, 'seg-primera', JSON.stringify(origen));

  var pagina = location.pathname.replace(/\.html$/, '').replace(/^\/$/, '/index') + (q.get('p') ? '?p=' + q.get('p') : '');
  var cola = [], t0 = Date.now();
  function ev(tipo, datos) {
    cola.push({ t: Date.now(), tipo: tipo, d: datos || {} });
    if (cola.length >= 20) enviar();
  }
  function enviar() {
    if (!cola.length) return;
    var cuerpo = JSON.stringify({ v: visitante, s: sesion, p: pagina, e: cola.splice(0) });
    if (!(navigator.sendBeacon && navigator.sendBeacon('/api/ev', new Blob([cuerpo], { type: 'text/plain' }))))
      fetch('/api/ev', { method: 'POST', body: cuerpo, keepalive: true }).catch(function () {});
  }
  // El pago embebido (/checkout, /continuar) avisa por acá cuando la persona empieza a cargar sus datos.
  window.segPago = function (d) { ev('pago', d); enviar(); };
  setInterval(enviar, 5000);
  addEventListener('pagehide', function () { ev('salida', { seg: Math.round((Date.now() - t0) / 1000), bajo: maxBajada }); enviar(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') enviar(); });

  ev('visita', {
    origen: origen, primera: JSON.parse(get(ls, 'seg-primera') || 'null'), app: app,
    disp: /Mobi|Android|iPhone/.test(ua) ? 'movil' : 'compu', ancho: innerWidth, idioma: navigator.language, ua: ua.slice(0, 250),
  });

  // Hasta dónde baja (25/50/75/100 %)
  var maxBajada = 0;
  addEventListener('scroll', function () {
    var h = document.documentElement.scrollHeight - innerHeight;
    var p = h > 0 ? Math.min(100, Math.round(scrollY / h * 100)) : 100;
    [25, 50, 75, 100].forEach(function (m) { if (p >= m && maxBajada < m) { maxBajada = m; ev('bajada', { pct: m }); } });
  }, { passive: true });

  function nombre(el) {
    var t = el.getAttribute('data-seccion');
    var h = !t && (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby')) || el.querySelector('h1,h2,h3'));
    t = t || (h && h.textContent) || el.id || el.className || '';
    return t.replace(/\s+/g, ' ').trim().slice(0, 50);
  }
  function arrancar() {
    // Secciones vistas (al menos un tercio en pantalla), en el orden de la página
    var secciones = [].slice.call(document.querySelectorAll('section, [data-seccion]'));
    if ('IntersectionObserver' in window) {
      var vistas = {};
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          if (!e.isIntersecting) return;
          var i = secciones.indexOf(e.target);
          if (!vistas[i]) { vistas[i] = 1; ev('seccion', { n: i, nombre: nombre(e.target) }); }
          io.unobserve(e.target);
        });
      }, { threshold: [0.33] });
      secciones.forEach(function (s) { io.observe(s); });
    }

    // Videos: reproducir, 25/50/75/100 % y pausas
    [].slice.call(document.querySelectorAll('video')).forEach(function (v, i) {
      var id = (v.getAttribute('src') || (v.querySelector('source') || {}).src || 'video-' + i).split('/').pop();
      var hitos = {}, maximo = 0;
      v.addEventListener('play', function () { if (!v.muted || v.controls) ev('video', { id: id, accion: 'play', seg: Math.round(v.currentTime) }); });
      v.addEventListener('pause', function () { if (!v.ended && (!v.muted || v.controls)) ev('video', { id: id, accion: 'pausa', seg: Math.round(v.currentTime) }); });
      v.addEventListener('timeupdate', function () {
        if (!v.duration || v.muted && !v.controls) return;
        var p = v.currentTime / v.duration * 100; maximo = Math.max(maximo, p);
        [25, 50, 75, 100].forEach(function (m) { if ((m === 100 ? p >= 97 : p >= m) && !hitos[m]) { hitos[m] = 1; ev('video', { id: id, accion: m + '%', dur: Math.round(v.duration) }); } });
      });
    });

    // Al pago de Stripe se le suma el visitante, después de lo que ya puso la página (landing-a, dopa-49…)
    function marcarPago(a) {
      try {
        var u = new URL(a.href), base = (u.searchParams.get('client_reference_id') || a.getAttribute('data-pago') || pagina.replace(/\W+/g, '-').replace(/^-|-$/g, '')).split('__')[0];
        u.searchParams.set('client_reference_id', (base + '__' + visitante).replace(/[^\w-]/g, '-').slice(0, 200));
        a.href = u.toString();
      } catch (e) {}
    }
    document.querySelectorAll('a[href*="buy.stripe.com"]').forEach(marcarPago);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar();

  // Clics en todo lo que se toca; el pago abierto se marca aparte
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a, button, [role=button], summary, input[type=submit]');
    if (!a) return;
    var texto = (a.getAttribute('aria-label') || a.textContent || a.value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    var sec = a.closest('section, [data-seccion]');
    var datos = { texto: texto, href: (a.getAttribute('href') || '').slice(0, 200), seccion: sec ? nombre(sec) : '' };
    if (/buy\.stripe\.com|checkout\.stripe\.com/.test(a.href || '')) {
      try { datos.ref = new URL(a.href).searchParams.get('client_reference_id'); } catch (x) {}
      ev('pago', datos); enviar();
    } else ev('clic', datos);
    if (a.href && a.target !== '_blank' && !/^#|^javascript/.test(a.getAttribute('href') || '')) enviar();
  }, true);

  // Correo dejado en un formulario (sin guardar el texto: solo que lo dejó)
  document.addEventListener('submit', function (e) { ev('formulario', { id: e.target.id || e.target.className || '' }); enviar(); }, true);

  if (CLARITY && CLARITY.indexOf('__') !== 0) {
    (function (c, l, a, r, i, t, y) {
      c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
      t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i;
      y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y);
    })(window, document, 'clarity', 'script', CLARITY);
    window.clarity('identify', visitante, sesion, pagina);
    window.clarity('set', 'visitante', visitante);
    window.clarity('set', 'fuente', fuente);
  }
})();
