// El pago dentro de la página con Stripe, para /checkout (7 € una vez) y /continuar (los planes del día 7).
// armarPago pide el cobro a /api/checkout y monta Apple Pay / Google Pay y la tarjeta en los elementos que recibe.
const stripe = Stripe('pk_live_51Ub5Q1Is44gKID43CesvQB5quCIGHbAnpU789zNSlLVs0Ldeb2ot9UB5X8IDtWqC4Xo5jS2LVnNgc4YDF3QExJxB00pPmQFXyv', { locale: 'es' });
const APARIENCIA = {
  theme: 'stripe',
  variables: { colorPrimary: '#171717', colorText: '#171717', colorTextSecondary: '#6b6b6b', colorTextPlaceholder: '#a8a8a8', colorDanger: '#b3302c', borderRadius: '10px', fontSizeBase: '16px', fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Ubuntu, system-ui, sans-serif" },
  rules: { '.Input': { border: '1px solid #e6e6e6', boxShadow: 'none', padding: '14px 15px' }, '.Input:focus': { border: '1px solid #171717', boxShadow: 'none' }, '.Label': { fontSize: '14px' } },
};
const CORREO_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let visitante = ''; try { visitante = localStorage.getItem('seg-v') || ''; } catch {}

/** z: { form, correo, ayuda, elemento, billeteras, pliegueBilleteras, fallo, boton }. Sin z.correo, el correo ya lo puso el servidor. */
function armarPago(pedido, z) {
  const textoBoton = z.boton.textContent;
  let pagando = false, avisado = false;
  // Pago abierto = la persona empezó a cargar sus datos, no que vio la página.
  const abrio = como => { if (!avisado && window.segPago) { avisado = true; window.segPago({ texto: textoBoton, como }); } };
  const listo = (async () => {
    if (!visitante) try { visitante = localStorage.getItem('seg-v') || ''; } catch {}
    const r = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...pedido, visitante }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    const cobro = await stripe.initCheckout({ fetchClientSecret: async () => d.secreto, elementsOptions: { appearance: APARIENCIA } });
    const tarjeta = cobro.createPaymentElement({ layout: 'tabs', wallets: { applePay: 'never', googlePay: 'never' } });
    tarjeta.on('focus', () => abrio('tarjeta'));
    tarjeta.mount(z.elemento);
    const express = cobro.createExpressCheckoutElement({ buttonHeight: 55, buttonTheme: { applePay: 'black', googlePay: 'white' }, layout: { maxColumns: 1, maxRows: 0 } });
    express.on('ready', e => { if (e.availablePaymentMethods) z.pliegueBilleteras.classList.add('ver'); });
    express.on('click', e => { abrio('billetera'); e.resolve?.(); });
    express.on('confirm', async e => {
      const x = await cobro.confirm({ expressCheckoutConfirmEvent: e });
      if (x.type === 'error') z.fallo.textContent = x.error.message;
    });
    express.mount(z.billeteras);
    return cobro;
  })();
  listo.catch(e => { console.error(e); z.fallo.textContent = e.message || 'No pudimos preparar el pago. Recarga la página.'; });
  z.correo?.addEventListener('focus', () => abrio('correo'));
  z.correo?.addEventListener('input', () => z.ayuda.classList.remove('ver'));
  z.form.addEventListener('submit', async e => {
    e.preventDefault();
    if (pagando) return;
    const correo = z.correo?.value.trim();
    if (z.correo && !CORREO_OK.test(correo)) { z.ayuda.classList.add('ver'); z.correo.focus(); return; }
    abrio('boton'); pagando = true; z.boton.disabled = true; z.fallo.textContent = ''; z.boton.textContent = 'Procesando…';
    try {
      const c = await listo;
      if (z.correo) { const p = await c.updateEmail(correo); if (p.type === 'error') throw new Error(p.error.message); }
      const x = await c.confirm();
      if (x.type === 'error') throw new Error(x.error.message);
    } catch (err) { z.fallo.textContent = err.message || 'No se pudo hacer el pago. Prueba de nuevo.'; }
    finally { pagando = false; z.boton.disabled = false; z.boton.textContent = textoBoton; }
  });
}
const mostrarListo = (titulo, ...parrafos) => {
  document.querySelector('main').innerHTML = `<div class="listo"><div class="logo"><i></i><i></i></div><h1>${titulo}</h1>${parrafos.map(p => `<p class="gris">${p}</p>`).join('')}</div>`;
};
