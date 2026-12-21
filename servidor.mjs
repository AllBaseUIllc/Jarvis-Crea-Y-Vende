// Sirve la landing y la oferta de descuento por correo (15 minutos, un uso, todos los planes).
// Sin dependencias: node servidor.mjs
//
// Variables:
//   PORT                   puerto (8810)
//   DESCUENTO_PORCENTAJE   20
//   DESCUENTO_MINUTOS      15
//   STRIPE_SECRET_KEY      clave secreta de Stripe de Jarvis
//   STRIPE_CUPON           id del cupón de Stripe (mismo %, todos los planes)
//
// Con Stripe configurado, cada correo recibe un código de promoción propio que Stripe vence a los
// 15 minutos y acepta una sola vez: aunque vuelvan desde el historial, el pago lo rechaza.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { seguimiento } from './seguimiento.mjs';

const RAIZ = path.dirname(new URL(import.meta.url).pathname);
const DATOS = process.env.DATOS_DIR || path.join(RAIZ, 'datos');
const PUERTO = +(process.env.PORT || 8810);
const PORCENTAJE = +(process.env.DESCUENTO_PORCENTAJE || 20);
const MINUTOS = +(process.env.DESCUENTO_MINUTOS || 15);
const { STRIPE_SECRET_KEY, STRIPE_CUPON } = process.env;

fs.mkdirSync(DATOS, { recursive: true });
const archivoOfertas = path.join(DATOS, 'ofertas.json');
const ofertas = fs.existsSync(archivoOfertas) ? JSON.parse(fs.readFileSync(archivoOfertas, 'utf8')) : {};
const guardar = () => fs.writeFileSync(archivoOfertas, JSON.stringify(ofertas, null, 1));

async function crearCodigo(vence) {
  if (!STRIPE_SECRET_KEY || !STRIPE_CUPON) return null;
  const codigo = 'JARVIS-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  const r = await fetch('https://api.stripe.com/v1/promotion_codes', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ coupon: STRIPE_CUPON, code: codigo, max_redemptions: '1', expires_at: String(Math.floor(vence / 1000)) }),
  });
  if (!r.ok) throw new Error('Stripe: ' + (await r.text()));
  return codigo;
}

// suscripciones vivas de Allbase Dopado con ese correo (Payment Links crea un cliente por pago, por eso se recorren todos)
async function suscripcionesVivas(email) {
  const clave = process.env.STRIPE_LECTURA || STRIPE_SECRET_KEY;
  if (!clave) return 0;
  const pedir = async url => {
    const r = await fetch('https://api.stripe.com/v1/' + url, { headers: { Authorization: 'Bearer ' + clave }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error('Stripe: ' + r.status);
    return (await r.json()).data;
  };
  const clientes = await pedir('customers?limit=20&email=' + encodeURIComponent(email));
  let vivas = 0;
  for (const c of clientes) {
    const subs = await pedir(`subscriptions?limit=20&status=all&customer=${c.id}`);
    vivas += subs.filter(s => ['active', 'trialing', 'past_due'].includes(s.status)).length;
  }
  return vivas;
}

// El cobro dentro de la página (Stripe Elements). /checkout cobra 7 € una sola vez, sin suscripción ni renovación: da 7
// días desde que activa. /continuar (el día 7) cobra el plan que la persona elige, con los 7 € descontados del primer
// pago. metadata.link_dopado le dice al aviso de Allbase qué acceso dar; metadata.prueba_de, qué cuenta sigue.
const LINK_SEMANA = 'checkout-7-dias';
const LINKS_CHECKOUT = { semana: LINK_SEMANA, mensual: 'plink_1UgtQLIs44gKID43Edq0QHaU', anual: 'plink_1UgtSbIs44gKID434DomRTmC' };
const PRECIOS_CHECKOUT = { mensual: 'price_1UmevXIs44gKID43pmcGcBiA', anual: 'price_1UmeyHIs44gKID43ngx6yz03' };
const CUPON_PRUEBA = 'descuento-prueba-7-euros';
async function stripe(ruta, cuerpo) {
  const r = await fetch('https://api.stripe.com/v1/' + ruta, {
    method: cuerpo ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + STRIPE_SECRET_KEY, 'Stripe-Version': '2025-03-31.basil', ...(cuerpo && { 'Content-Type': 'application/x-www-form-urlencoded' }) },
    body: cuerpo && new URLSearchParams(cuerpo),
    signal: AbortSignal.timeout(10000),
  });
  const datos = await r.json();
  if (!r.ok) throw new Error('Stripe: ' + JSON.stringify(datos.error));
  return datos;
}
/** El pago de los 7 € que trae el correo del día 7 (?c=), o null si no es un pago hecho de la prueba. */
async function pruebaPagada(c) {
  if (!/^cs_[\w]{10,120}$/.test(c || '')) return null;
  const s = await stripe('checkout/sessions/' + c).catch(e => { if (/resource_missing/.test(e.message)) return null; throw e; });
  return s && s.payment_status === 'paid' && s.metadata?.link_dopado === LINK_SEMANA ? s : null;
}
/** El descuento de 7 € del primer cobro: se crea en Stripe la primera vez que hace falta. */
let cuponListo = false;
async function cuponDePrueba() {
  if (cuponListo) return CUPON_PRUEBA;
  await stripe('coupons/' + CUPON_PRUEBA).catch(e => {
    if (!/resource_missing/.test(e.message)) throw e;
    return stripe('coupons', { id: CUPON_PRUEBA, name: 'Los 7 € de tu prueba', amount_off: '700', currency: 'eur', duration: 'once' });
  });
  cuponListo = true;
  return CUPON_PRUEBA;
}
async function sesionDeCobro(plan, email, origen, visitante, prueba) {
  const link = LINKS_CHECKOUT[plan];
  const comun = {
    ui_mode: 'custom', 'payment_method_types[0]': 'card', 'line_items[0][quantity]': '1', 'metadata[link_dopado]': link,
    client_reference_id: 'checkout-' + plan + (visitante ? '__' + visitante : ''),
  };
  if (plan === 'semana') return stripe('checkout/sessions', {
    ...comun, mode: 'payment', customer_creation: 'always', ...(email && { customer_email: email }),
    'line_items[0][price_data][currency]': 'eur', 'line_items[0][price_data][unit_amount]': '700',
    'line_items[0][price_data][product_data][name]': 'Optimización de Claude Code: 7 días',
    return_url: origen + '/checkout?listo={CHECKOUT_SESSION_ID}',
  });
  // Sin prueba gratis: el plan se cobra al elegirlo.
  return stripe('checkout/sessions', {
    ...comun, mode: 'subscription', 'line_items[0][price]': PRECIOS_CHECKOUT[plan], 'subscription_data[metadata][link_dopado]': link,
    ...(prueba ? {
      ...(prueba.customer ? { customer: prueba.customer } : { customer_email: prueba.customer_details.email }),
      'discounts[0][coupon]': await cuponDePrueba(), 'metadata[prueba_de]': prueba.id, 'subscription_data[metadata][prueba_de]': prueba.id,
    } : email && { customer_email: email }),
    return_url: origen + '/continuar?' + (prueba ? 'prueba=1&' : '') + 'listo={CHECKOUT_SESSION_ID}',
  });
}

const vista = o => ({ email: o.email, porcentaje: o.porcentaje, vence: o.vence, ahora: Date.now(),
  vigente: Date.now() < o.vence, codigo: Date.now() < o.vence ? o.codigo : null });

function json(res, estado, cuerpo) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(cuerpo));
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.css': 'text/css', '.js': 'text/javascript', '.apk': 'application/vnd.android.package-archive', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

// archivos estáticos, con pedidos por partes (Range) que Safari exige para los videos
function estatico(req, res) {
  let ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (ruta === '/') ruta = '/index.html';
  // /test es la variante de la landing de Claude que publica en las redes (test.html)
  if (ruta === '/test') ruta = '/test.html';
  // /checkout es la página de pago de Allbase Dopado (va en la bio de Instagram)
  if (ruta === '/checkout') ruta = '/checkout.html';
  // /continuar es donde se elige el plan al terminar los 7 días (llega por correo)
  if (ruta === '/continuar') ruta = '/continuar.html';
  // visitas de cada variante del A/B, para dividir por los pagos de Stripe (client_reference_id)
  if (ruta === '/a.html' || ruta === '/b.html') fs.appendFile(path.join(DATOS, 'visitas.csv'), `${new Date().toISOString()},${ruta[1]}\n`, () => {});
  const archivo = path.join(RAIZ, path.normalize(ruta));
  const publico = archivo.startsWith(RAIZ + path.sep) && !/[\\/](datos|\.git)([\\/]|$)|servidor\.mjs$|seguimiento\.mjs$|panel\.html$/.test(archivo.slice(RAIZ.length));
  if (!publico || !fs.existsSync(archivo) || !fs.statSync(archivo).isFile()) { res.writeHead(404); return res.end('No existe'); }
  const total = fs.statSync(archivo).size, tipo = TIPOS[path.extname(archivo)] || 'application/octet-stream';
  // el html nunca queda guardado en el teléfono: cada cambio se ve al recargar
  const cache = tipo.startsWith('text/html') ? { 'Cache-Control': 'no-cache' } : {};
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { ...cache, 'Content-Type': tipo, 'Content-Length': total, 'Accept-Ranges': 'bytes' }); return fs.createReadStream(archivo).pipe(res); }
  const ini = m[1] ? +m[1] : total - +m[2], fin = Math.min(m[1] && m[2] ? +m[2] : total - 1, total - 1);
  res.writeHead(206, { 'Content-Type': tipo, 'Content-Range': `bytes ${ini}-${fin}/${total}`, 'Content-Length': fin - ini + 1, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(archivo, { start: ini, end: fin }).pipe(res);
}

http.createServer(async (req, res) => {
  try {
    if (await seguimiento(req, res)) return;
    if (req.method === 'POST' && req.url === '/api/descuento') {
      let cuerpo = '';
      for await (const parte of req) { cuerpo += parte; if (cuerpo.length > 2000) return json(res, 413, { error: 'Pedido demasiado grande.' }); }
      const email = String(JSON.parse(cuerpo || '{}').email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Escribe un correo válido.' });
      // una oferta por correo: si ya la pidió, vuelve a la misma (vencida o no), no se reinicia
      const previa = Object.entries(ofertas).find(([, o]) => o.email === email);
      if (previa) return json(res, 200, { id: previa[0] });
      const vence = Date.now() + MINUTOS * 60_000;
      const codigo = await crearCodigo(vence);
      const id = crypto.randomBytes(9).toString('base64url');
      ofertas[id] = { email, porcentaje: PORCENTAJE, vence, codigo, creada: Date.now() };
      guardar();
      fs.appendFileSync(path.join(DATOS, 'correos.csv'), `${new Date().toISOString()},${email},${codigo || ''}\n`);
      return json(res, 200, { id });
    }
    // antes de ir al pago: ¿ese correo ya tiene Allbase Dopado? (avisa, no bloquea)
    if (req.method === 'POST' && req.url === '/api/suscripcion') {
      let cuerpo = '';
      for await (const parte of req) { cuerpo += parte; if (cuerpo.length > 500) return json(res, 413, { error: 'Pedido demasiado grande.' }); }
      const email = String(JSON.parse(cuerpo || '{}').email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Escribe un correo válido, por ejemplo nombre@gmail.com.' });
      try { return json(res, 200, { vivas: await suscripcionesVivas(email) }); }
      catch (e) { console.error(e); return json(res, 200, { vivas: 0 }); }
    }
    // /checkout: arma el cobro del plan elegido y devuelve el secreto para mostrar la tarjeta en la página
    if (req.method === 'POST' && req.url === '/api/checkout') {
      let cuerpo = '';
      for await (const parte of req) { cuerpo += parte; if (cuerpo.length > 500) return json(res, 413, { error: 'Pedido demasiado grande.' }); }
      const { plan, email: correo, visitante, c } = JSON.parse(cuerpo || '{}');
      const email = String(correo || '').trim().toLowerCase();
      if (!Object.hasOwn(LINKS_CHECKOUT, plan)) return json(res, 400, { error: 'Elige un plan.' });
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Escribe un correo válido, por ejemplo nombre@gmail.com.' });
      const origen = 'https://' + (req.headers['x-forwarded-host'] || req.headers.host);
      try {
        const prueba = c && plan !== 'semana' ? await pruebaPagada(c) : null;
        // La página mostró el precio con descuento: si no se puede comprobar, no se cobra otro.
        if (c && plan !== 'semana' && !prueba) return json(res, 400, { error: 'No encontramos el pago de tu prueba. Abre de nuevo el enlace de tu correo.' });
        // Dos pestañas del correo abiertas: no se le cobra un segundo plan a quien ya eligió uno.
        if (prueba && await suscripcionesVivas(prueba.customer_details.email.toLowerCase()).catch(() => 0)) return json(res, 400, { error: 'Ya tienes un plan activo: no hace falta que pagues de nuevo.' });
        const sesion = await sesionDeCobro(plan, email, origen, /^[\w-]{6,40}$/.test(visitante || '') ? visitante : '', prueba);
        return json(res, 200, { secreto: sesion.client_secret });
      } catch (e) { console.error(e); return json(res, 502, { error: 'No pudimos preparar el pago. Prueba de nuevo en un momento.' }); }
    }
    // /continuar: ¿el enlace del correo es de una prueba pagada? ¿ya eligió un plan?
    if (req.method === 'GET' && req.url.startsWith('/api/continuar?')) {
      try {
        const prueba = await pruebaPagada(new URL(req.url, 'http://x').searchParams.get('c'));
        const email = prueba?.customer_details?.email?.toLowerCase();
        const vivas = email ? await suscripcionesVivas(email).catch(e => { console.error(e); return 0; }) : 0;
        return json(res, 200, { prueba: !!prueba, yaTiene: vivas > 0 });
      } catch (e) { console.error(e); return json(res, 502, { error: 'No pudimos cargar los planes. Prueba de nuevo en un momento.' }); }
    }
    // visita de cada precio de dopa.html (dopa-97, dopa-197, dopa-297), para dividir por los pagos
    if (req.method === 'POST' && req.url === '/api/visita') {
      let cuerpo = '';
      for await (const parte of req) { cuerpo += parte; if (cuerpo.length > 40) break; }
      if (/^(dopa-(97|197|297)|aviso-(repetida|sumo-otra|vio-la-suya))$/.test(cuerpo)) fs.appendFile(path.join(DATOS, 'visitas.csv'), `${new Date().toISOString()},${cuerpo}\n`, () => {});
      res.writeHead(204); return res.end();
    }
    const m = /^\/api\/descuento\/([\w-]+)$/.exec(req.url);
    if (req.method === 'GET' && m) {
      const o = ofertas[m[1]];
      return o ? json(res, 200, vista(o)) : json(res, 404, { error: 'No existe.' });
    }
    estatico(req, res);
  } catch (e) {
    console.error(e);
    json(res, 500, { error: 'No pudimos activar tu descuento. Prueba de nuevo en un momento.' });
  }
}).listen(PUERTO, () => console.log(`Jarvis en http://localhost:${PUERTO} · ${PORCENTAJE}% · ${MINUTOS} min · Stripe ${STRIPE_SECRET_KEY && STRIPE_CUPON ? 'conectado' : 'sin configurar'}`));
