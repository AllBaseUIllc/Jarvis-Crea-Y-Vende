// Barra de abajo de la app del teléfono (Embudo y Panel) y deslizar hacia abajo para actualizar.
// Solo aparece adentro de la app: la APK abre /embudo?app=1 y eso queda recordado; en el iPhone, cuando se abre
// desde el ícono del inicio (pantalla completa). En el navegador no se ve.
(() => {
  const aparte = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  try {
    if (new URLSearchParams(location.search).has('app')) localStorage.setItem('en-app', '1');
    if (localStorage.getItem('en-app') !== '1' && !window.Capacitor && !aparte) return;
  } catch { if (!window.Capacitor && !aparte) return; }
  const pagina = location.pathname.replace('/', '') || 'embudo';
  document.documentElement.classList.add('en-app');
  // el embudo es claro: el panel también, así la app no cambia de tema entre pestañas
  document.documentElement.dataset.theme = 'light';
  const estilo = document.createElement('style');
  estilo.textContent = `
    .en-app body { padding-bottom: calc(72px + env(safe-area-inset-bottom)) !important; animation: app-entra .2s ease both; }
    @keyframes app-entra { from { opacity: 0; } }
    /* barra clara como las páginas, que se esconde al bajar y vuelve al subir: no tapa lo que se está leyendo */
    #app-barra { position: fixed; left: 12px; right: 12px; bottom: calc(10px + env(safe-area-inset-bottom)); z-index: 50; display: flex; gap: 4px; padding: 4px;
      background: rgba(255,255,255,.86); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); border: 1px solid #e2e2e2; border-radius: 999px;
      box-shadow: 0 6px 24px rgba(0,0,0,.10); font: 600 13px Inter, system-ui, sans-serif; transition: transform .25s ease, opacity .25s ease; }
    #app-barra.oculta { transform: translateY(calc(100% + 24px)); opacity: 0; }
    #app-barra a { flex: 1; display: flex; align-items: center; justify-content: center; gap: 7px; height: 44px; color: #4a4a4a; text-decoration: none;
      border-radius: 999px; transition: color .2s ease, background-color .2s ease; -webkit-tap-highlight-color: transparent; }
    #app-barra svg { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 1.9; }
    #app-barra [aria-current=page] { background: #171717; color: #fff; }
    #app-tirar { position: fixed; left: 50%; top: 10px; z-index: 60; width: 36px; height: 36px; margin-left: -18px; border-radius: 50%; background: #fff;
      box-shadow: 0 2px 10px rgba(0,0,0,.15); display: grid; place-items: center; opacity: 0; transform: translateY(-50px); transition: opacity .2s ease, transform .2s ease; pointer-events: none; }
    #app-tirar i { width: 12px; height: 12px; border-radius: 3px; background: #bb8734; transform: rotate(45deg); }
    #app-tirar.carga i { animation: app-late .8s ease-in-out infinite; }
    @keyframes app-late { 50% { transform: rotate(45deg) scale(.6); opacity: .6; } }
    /* lo que es configuración pendiente (no un dato) no se le muestra a Pablo */
    .en-app .solo-web { display: none !important; }`;
  document.head.appendChild(estilo);
  const icono = {
    embudo: '<svg viewBox="0 0 24 24"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>',
    panel: '<svg viewBox="0 0 24 24"><path d="M4 13h4v7H4zM10 8h4v12h-4zM16 4h4v16h-4z"/></svg>',
  };
  addEventListener('DOMContentLoaded', () => {
    const barra = document.createElement('nav');
    barra.id = 'app-barra';
    barra.setAttribute('aria-label', 'Secciones');
    barra.innerHTML = [['embudo', 'Embudo'], ['panel', 'Panel']].map(([p, t]) =>
      `<a href="/${p}"${p === pagina ? ' aria-current="page"' : ''}>${icono[p]}${t}</a>`).join('');
    document.body.appendChild(barra);
    // al bajar se esconde, al subir o al llegar al final vuelve
    let yAntes = scrollY;
    addEventListener('scroll', () => {
      const y = scrollY, alFinal = innerHeight + y >= document.documentElement.scrollHeight - 4;
      if (Math.abs(y - yAntes) < 6) return;
      barra.classList.toggle('oculta', y > yAntes && y > 80 && !alFinal);
      yAntes = y;
    }, { passive: true });

    // deslizar hacia abajo desde arriba de todo: vuelve a pedir los datos sin borrar lo que se ve
    const tirar = document.createElement('div');
    tirar.id = 'app-tirar'; tirar.innerHTML = '<i></i>';
    document.body.appendChild(tirar);
    let y0 = null, d = 0;
    addEventListener('touchstart', e => { y0 = scrollY <= 0 ? e.touches[0].clientY : null; d = 0; }, { passive: true });
    addEventListener('touchmove', e => {
      if (y0 == null) return;
      d = Math.max(0, e.touches[0].clientY - y0);
      tirar.style.opacity = String(Math.min(1, d / 90));
      tirar.style.transform = `translateY(${Math.min(d, 90) - 50}px)`;
    }, { passive: true });
    addEventListener('touchend', async () => {
      if (y0 == null) return;
      y0 = null; tirar.style.transform = ''; tirar.style.opacity = '';
      if (d < 90 || typeof window.cargar !== 'function') return;
      tirar.classList.add('carga'); tirar.style.opacity = '1'; tirar.style.transform = 'translateY(0)';
      try { await window.cargar(); } finally { tirar.classList.remove('carga'); tirar.style.opacity = ''; tirar.style.transform = ''; }
    });
  });
})();
