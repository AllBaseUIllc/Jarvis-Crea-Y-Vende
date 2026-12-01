// Barra de abajo de la app del teléfono (Embudo y Panel) y deslizar hacia abajo para actualizar.
// Solo aparece adentro de la app: la APK abre /embudo?app=1 y eso queda recordado; en el navegador no se ve.
(() => {
  try {
    if (new URLSearchParams(location.search).has('app')) localStorage.setItem('en-app', '1');
    if (localStorage.getItem('en-app') !== '1' && !window.Capacitor) return;
  } catch { if (!window.Capacitor) return; }
  const pagina = location.pathname.replace('/', '') || 'embudo';
  document.documentElement.classList.add('en-app');
  // el embudo es claro: el panel también, así la app no cambia de tema entre pestañas
  document.documentElement.dataset.theme = 'light';
  const estilo = document.createElement('style');
  estilo.textContent = `
    .en-app body { padding-bottom: calc(84px + env(safe-area-inset-bottom)) !important; animation: app-entra .2s ease both; }
    @keyframes app-entra { from { opacity: 0; } }
    #app-barra { position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; display: flex; gap: 6px; padding: 8px 12px calc(10px + env(safe-area-inset-bottom));
      background: #161310; border-top: 1px solid #403526; font: 500 12px 'DM Sans', system-ui, sans-serif; }
    #app-barra a { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 7px 0; color: #c3b8aa; text-decoration: none;
      border-radius: 14px; transition: color .2s ease, background-color .2s ease; -webkit-tap-highlight-color: transparent; }
    #app-barra svg { width: 22px; height: 22px; stroke: currentColor; fill: none; stroke-width: 1.8; }
    #app-barra [aria-current=page] { color: #f1c66e; font-weight: 700; background: #201b15; }
    #app-tirar { position: fixed; left: 50%; top: 10px; z-index: 60; width: 40px; height: 40px; margin-left: -20px; border-radius: 50%; background: #161310;
      border: 1px solid #403526; display: grid; place-items: center; opacity: 0; transform: translateY(-50px); transition: opacity .2s ease, transform .2s ease; pointer-events: none; }
    #app-tirar i { width: 14px; height: 14px; border-radius: 4px; background: #f1c66e; transform: rotate(45deg); }
    #app-tirar.carga i { animation: app-late .8s ease-in-out infinite; }
    @keyframes app-late { 50% { transform: rotate(45deg) scale(.6); opacity: .6; } }`;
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
