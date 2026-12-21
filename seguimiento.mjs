// Seguimiento de la landing, lado servidor: guarda lo que manda seguimiento.js y arma el panel.
// Uso desde el servidor:  if (await seguimiento(req, res)) return;
//
// Variables:
//   PANEL_CLAVE     clave para entrar a /panel (sin ella el panel no abre)
//   CLARITY_ID      proyecto de Microsoft Clarity (mapas de calor y grabaciones); vacío = sin Clarity
//   STRIPE_LECTURA  clave restringida de Stripe, solo lectura de Checkout Sessions: cruza cada pago con su visitante
//   DATOS_DIR       carpeta de los datos (eventos.jsonl)
//   ALLBASE_API_KEY clave de API de la organización Jarvis Crea en Allbase: vistas y comentarios de las cuentas
//   ALLBASE_AGENTE  el agente de Allbase cuyas cuentas se miden (el que contesta @optimiza_tu_ia)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const RAIZ = path.dirname(new URL(import.meta.url).pathname);
const DATOS = process.env.DATOS_DIR || path.join(RAIZ, 'datos');
const ARCHIVO = path.join(DATOS, 'eventos.jsonl');
// La clave del panel va fija en el código: Render no la tiene cargada y el panel quedaba cerrado.
const PANEL_CLAVE = process.env.PANEL_CLAVE || '00bc9a330761e685827f0215';
const { CLARITY_ID = '', STRIPE_LECTURA, ALLBASE_API_KEY, ALLBASE_AGENTE = 'e19567ad-6e43-41e5-809a-08e5c684a85c', ALLBASE_URL = 'https://dashboard.allbase.com.ar' } = process.env;
fs.mkdirSync(DATOS, { recursive: true });

const TIPOS = new Set(['visita', 'seccion', 'bajada', 'video', 'clic', 'pago', 'formulario', 'salida']);
const limpio = (x, n) => String(x ?? '').slice(0, n);

function json(res, estado, cuerpo) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(cuerpo));
}

async function leerCuerpo(req, max) {
  let c = '';
  for await (const p of req) { c += p; if (c.length > max) return null; }
  return c;
}

// ---- eventos ----
let cache = { tam: -1, filas: [] };
function eventos() {
  const tam = fs.existsSync(ARCHIVO) ? fs.statSync(ARCHIVO).size : 0;
  if (tam !== cache.tam) {
    const filas = tam ? fs.readFileSync(ARCHIVO, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
    cache = { tam, filas };
  }
  return cache.filas;
}

// ---- Stripe: sesiones de pago del período (completas, abiertas y vencidas) ----
let cacheStripe = { hasta: 0, desde: 0, sesiones: [], error: null };
async function sesionesStripe(desde) {
  if (!STRIPE_LECTURA) return { sesiones: [], error: 'Falta STRIPE_LECTURA: los pagos hechos no se ven.' };
  if (cacheStripe.desde <= desde && Date.now() < cacheStripe.hasta) return cacheStripe;
  const sesiones = [];
  let despues = null, error = null;
  try {
    for (let i = 0; i < 20; i++) {
      const q = new URLSearchParams({ limit: '100', 'created[gte]': String(Math.floor(desde / 1000)) });
      if (despues) q.set('starting_after', despues);
      const r = await fetch('https://api.stripe.com/v1/checkout/sessions?' + q, { headers: { Authorization: 'Bearer ' + STRIPE_LECTURA } });
      const j = await r.json();
      if (!r.ok) { error = 'Stripe: ' + (j.error?.message || r.status); break; }
      for (const s of j.data) sesiones.push({
        id: s.id, ref: s.client_reference_id || '', estado: s.status, pagado: s.payment_status === 'paid' || s.status === 'complete',
        monto: (s.amount_total || 0) / 100, moneda: (s.currency || '').toUpperCase(), t: s.created * 1000,
        correo: s.customer_details?.email || '', modo: s.mode,
      });
      if (!j.has_more) break;
      despues = j.data.at(-1).id;
    }
  } catch (e) { error = 'Stripe: ' + e.message; }
  cacheStripe = { desde, hasta: Date.now() + 2 * 60_000, sesiones, error };
  return cacheStripe;
}

// ---- el panel ----
async function resumen(dias) {
  const ahora = Date.now(), desde = ahora - dias * 86400_000;
  const evs = eventos().filter(e => e.t >= desde);
  const { sesiones, error } = await sesionesStripe(desde);
  const pagosDe = {};
  for (const s of sesiones) {
    const v = s.ref.split('__')[1];
    if (v) (pagosDe[v] ||= []).push(s);
  }

  const personas = new Map();
  for (const e of evs) {
    let p = personas.get(e.v);
    if (!p) personas.set(e.v, p = { v: e.v, primera: e.t, ultima: e.t, fuente: 'directo', origen: null, app: '', disp: '', pais: '',
      paginas: new Set(), sesiones: new Set(), secciones: {}, bajada: {}, videos: {}, clics: [], pagos: [], formularios: 0, segundos: 0, linea: [] });
    p.ultima = Math.max(p.ultima, e.t);
    p.paginas.add(e.p); p.sesiones.add(e.s);
    if (e.pais) p.pais = e.pais;
    const d = e.d || {};
    if (e.tipo === 'visita') {
      // atribución a la última fuente que no sea directa, como Skool
      if (d.origen?.fuente && (d.origen.fuente !== 'directo' || !p.origen)) { p.fuente = d.origen.fuente; p.origen = d.origen; }
      p.app = d.app || p.app; p.disp = d.disp || p.disp;
    }
    if (e.tipo === 'seccion') (p.secciones[e.p] ||= new Set()).add(d.n + '|' + d.nombre);
    if (e.tipo === 'bajada') p.bajada[e.p] = Math.max(p.bajada[e.p] || 0, d.pct);
    if (e.tipo === 'video' && /%$/.test(d.accion)) p.videos[d.id] = Math.max(p.videos[d.id] || 0, parseInt(d.accion));
    if (e.tipo === 'video' && d.accion === 'play') p.videos[d.id] ??= 0;
    if (e.tipo === 'clic') p.clics.push({ p: e.p, texto: d.texto, seccion: d.seccion });
    if (e.tipo === 'pago') p.pagos.push({ p: e.p, texto: d.texto, ref: d.ref });
    if (e.tipo === 'formulario') p.formularios++;
    if (e.tipo === 'salida') p.segundos += d.seg || 0;
    if (e.tipo !== 'salida' || (d.seg || 0) > 0) p.linea.push([e.t, e.p, e.tipo, d]);
  }

  const lista = [...personas.values()].map(p => {
    const stripe = pagosDe[p.v] || [];
    const pagado = stripe.filter(s => s.pagado);
    return { ...p, paginas: [...p.paginas], sesiones: p.sesiones.size,
      secciones: Object.fromEntries(Object.entries(p.secciones).map(([k, s]) => [k, s.size])),
      stripe, pago: pagado.length > 0, monto: pagado.reduce((a, s) => a + s.monto, 0), 
      // /checkout arma su cobro al cargar la página: esa sesión sola no es un pago abierto
      abrio: p.pagos.length > 0 || stripe.some(s => s.pagado || !/^checkout-/.test(s.ref)) };
  });

  const agrupar = clave => {
    const g = {};
    for (const p of lista) for (const k of [].concat(clave(p))) {
      const f = (g[k] ||= { clave: k, visitantes: 0, abrieron: 0, pagaron: 0, ingresos: 0, videos: 0 });
      f.visitantes++; if (p.abrio) f.abrieron++; if (p.pago) { f.pagaron++; f.ingresos += p.monto; }
      if (Object.keys(p.videos).length) f.videos++;
    }
    return Object.values(g).sort((a, b) => b.visitantes - a.visitantes);
  };

  // secciones y bajada por página: qué parte de los que entraron llegó a cada una
  const porPagina = {};
  for (const e of evs) {
    const pg = (porPagina[e.p] ||= { pagina: e.p, visitantes: new Set(), secciones: {}, bajada: { 25: new Set(), 50: new Set(), 75: new Set(), 100: new Set() }, clics: {}, segundos: [] });
    pg.visitantes.add(e.v);
    const d = e.d || {};
    if (e.tipo === 'seccion') (pg.secciones[d.n] ||= { n: d.n, nombre: d.nombre, v: new Set() }).v.add(e.v);
    if (e.tipo === 'bajada' && pg.bajada[d.pct]) pg.bajada[d.pct].add(e.v);
    if (e.tipo === 'clic' || e.tipo === 'pago') {
      const k = (e.tipo === 'pago' ? '💳 ' : '') + (d.texto || d.href || '(sin texto)') + (d.seccion ? ' · ' + d.seccion : '');
      ((pg.clics[k] ||= { texto: k, pago: e.tipo === 'pago', v: new Set(), veces: 0 }).v.add(e.v)), pg.clics[k].veces++;
    }
    if (e.tipo === 'salida' && d.seg > 0) pg.segundos.push(d.seg);
  }
  const mediana = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const paginas = Object.values(porPagina).map(pg => ({
    pagina: pg.pagina, visitantes: pg.visitantes.size, segundos: mediana(pg.segundos),
    secciones: Object.values(pg.secciones).sort((a, b) => a.n - b.n).map(s => ({ n: s.n, nombre: s.nombre, visitantes: s.v.size })),
    bajada: Object.fromEntries(Object.entries(pg.bajada).map(([k, s]) => [k, s.size])),
    clics: Object.values(pg.clics).map(c => ({ texto: c.texto, pago: c.pago, visitantes: c.v.size, veces: c.veces })).sort((a, b) => b.visitantes - a.visitantes).slice(0, 40),
  })).sort((a, b) => b.visitantes - a.visitantes);

  const videos = {};
  for (const p of lista) for (const [id, m] of Object.entries(p.videos)) {
    const v = (videos[id] ||= { id, play: 0, 25: 0, 50: 0, 75: 0, 100: 0 });
    v.play++; for (const h of [25, 50, 75, 100]) if (m >= h) v[h]++;
  }

  // por día
  const dia = t => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);   // hora de Argentina
  const porDia = {};
  for (let t = desde; t <= ahora; t += 86400_000) porDia[dia(t)] = { dia: dia(t), visitantes: new Set(), pagos: 0, ingresos: 0 };
  for (const e of evs) porDia[dia(e.t)]?.visitantes.add(e.v);
  for (const s of sesiones) if (s.pagado && porDia[dia(s.t)]) { porDia[dia(s.t)].pagos++; porDia[dia(s.t)].ingresos += s.monto; }

  // pagos de Stripe del período por etiqueta (incluye los que no tienen visitante: links viejos o compartidos)
  const etiquetas = {};
  for (const s of sesiones) {
    const k = s.ref.split('__')[0] || '(sin etiqueta)';
    const f = (etiquetas[k] ||= { clave: k, abiertos: 0, pagos: 0, ingresos: 0, moneda: s.moneda });
    f.abiertos++; if (s.pagado) { f.pagos++; f.ingresos += s.monto; }
  }

  const total = { visitantes: lista.length, sesiones: lista.reduce((a, p) => a + p.sesiones, 0),
    abrieron: lista.filter(p => p.abrio).length, pagaron: lista.filter(p => p.pago).length,
    ingresos: lista.reduce((a, p) => a + p.monto, 0),
    pagosStripe: sesiones.filter(s => s.pagado).length, ingresosStripe: sesiones.filter(s => s.pagado).reduce((a, s) => a + s.monto, 0),
    moneda: sesiones[0]?.moneda || '' };

  return {
    dias, desde, ahora, total, stripeError: error, clarity: CLARITY_ID || null,
    fuentes: agrupar(p => p.fuente), dispositivos: agrupar(p => p.disp || '¿?'), entradas: agrupar(p => p.paginas),
    campanas: agrupar(p => p.origen?.campana || p.origen?.contenido ? [p.fuente, p.origen.campana, p.origen.contenido].filter(Boolean).join(' / ') : []),
    paginas, videos: Object.values(videos).sort((a, b) => b.play - a.play), etiquetas: Object.values(etiquetas),
    porDia: Object.values(porDia).map(d => ({ ...d, visitantes: d.visitantes.size })),
    personas: lista.sort((a, b) => (b.pago - a.pago) || (b.abrio - a.abrio) || b.ultima - a.ultima).slice(0, 300)
      .map(p => ({ ...p, linea: p.linea.slice(-150) })),
  };
}

// ---- embudo de Allbase Dopado (/embudo): la landing /dopa, de la visita al pago ----
// Pruebas = pagos de Stripe completos de 0 € (empiezan los 7 días gratis); pagos = completos con monto.
// Los cobros al terminar la prueba no pasan por Checkout: esta clave de solo lectura no los ve.
async function embudo(dias) {
  const ahora = Date.now(), desde = ahora - dias * 86400_000;
  const esDopa = p => p === '/dopa';
  const evs = eventos().filter(e => e.t >= desde && esDopa(e.p));
  const { sesiones, error } = await sesionesStripe(desde);
  const dopa = sesiones.filter(s => /^dopa/.test(s.ref));
  const dia = t => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);
  const porDia = {};
  for (let t = desde; t <= ahora; t += 86400_000) porDia[dia(t)] = { dia: dia(t), visitas: new Set(), video: new Set(), pago: new Set(), pruebas: 0, pagos: 0 };

  const visitantes = new Set(), video = new Set(), abrieron = new Set(), porPrivado = new Set();
  const hitos = { 25: new Set(), 50: new Set(), 75: new Set(), 100: new Set() };
  for (const e of evs) {
    const d = e.d || {}, f = porDia[dia(e.t)];
    visitantes.add(e.v); f?.visitas.add(e.v);
    if (e.tipo === 'visita' && d.origen?.medio === 'dm') porPrivado.add(e.v);
    if (e.tipo === 'video' && (d.accion === 'play' || /%$/.test(d.accion))) { video.add(e.v); f?.video.add(e.v); }
    if (e.tipo === 'video' && hitos[parseInt(d.accion)]) hitos[parseInt(d.accion)].add(e.v);
    if (e.tipo === 'pago') { abrieron.add(e.v); f?.pago.add(e.v); }
  }
  const completas = dopa.filter(s => s.estado === 'complete');
  const pruebas = completas.filter(s => s.modo === 'subscription' && s.monto === 0);
  const pagos = completas.filter(s => s.monto > 0);
  for (const s of pruebas) if (porDia[dia(s.t)]) porDia[dia(s.t)].pruebas++;
  for (const s of pagos) if (porDia[dia(s.t)]) porDia[dia(s.t)].pagos++;
  const deVisitante = s => visitantes.has(s.ref.split('__')[1]);
  const suma = a => a.reduce((x, s) => x + s.monto, 0);
  // cada video vuelve a contar los hitos desde el que se vio: quien llegó al 50 % también pasó por el 25 %
  for (const v of video) for (const h of [75, 50, 25]) if ([...[100, 75, 50, 25].filter(x => x > h)].some(x => hitos[x].has(v))) hitos[h].add(v);
  return {
    dias, desde, ahora, stripeError: error,
    visitas: visitantes.size, porPrivado: porPrivado.size, video: video.size, abrieron: abrieron.size,
    pruebas: pruebas.length, pagos: pagos.length, ingresos: suma(pagos),
    atribuidos: { pruebas: pruebas.filter(deVisitante).length, pagos: pagos.filter(deVisitante).length, ingresos: suma(pagos.filter(deVisitante)) },
    abiertosStripe: dopa.length,
    retencion: { inicio: video.size, 25: hitos[25].size, 50: hitos[50].size, 75: hitos[75].size, 100: hitos[100].size },
    porDia: Object.values(porDia).map(d => ({ dia: d.dia, visitas: d.visitas.size, video: d.video.size, pago: d.pago.size, pruebas: d.pruebas, pagos: d.pagos })),
  };
}


// ---- KPIs de /checkout (pestaña Checkout de /embudo) ----
// Ventas, ingreso por mes, churn y quejas salen de las suscripciones de Stripe con los precios del checkout; las vistas
// y los comentarios, de Allbase (las cuentas de Instagram del agente). Todo con claves de solo lectura.
const PRECIOS_KPI = {
  price_1UmevXIs44gKID43pmcGcBiA: 'mensual',   // 19,97 €/mes, /checkout
  price_1UmeyHIs44gKID43ngx6yz03: 'anual',     // 159,76 €/año, /checkout
  price_1Uo1aFIs44gKID43I9kroz03: 'semanal',   // 7 USD/semana, link de pago (18/12)
};
const MESES_POR = { semanal: 12 / 52, mensual: 1, anual: 12 };   // un cobro, en meses

async function stripeLista(ruta, params) {
  const filas = [];
  let despues = null;
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({ limit: '100', ...params });
    if (despues) q.set('starting_after', despues);
    const r = await fetch('https://api.stripe.com/v1/' + ruta + '?' + q, { headers: { Authorization: 'Bearer ' + STRIPE_LECTURA }, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (!r.ok) throw new Error('Stripe (' + ruta + '): ' + (j.error?.message || r.status));
    filas.push(...j.data);
    if (!j.has_more) break;
    despues = j.data.at(-1).id;
  }
  return filas;
}

let cacheKpis = { hasta: 0, clave: '', datos: null };
async function stripeCheckout(desde) {
  const clave = String(Math.floor(desde / 3_600_000));
  if (cacheKpis.clave === clave && Date.now() < cacheKpis.hasta) return cacheKpis.datos;
  const desdeS = String(Math.floor(desde / 1000));
  const [subsPorPrecio, facturas, reembolsos, disputas, sesiones] = await Promise.all([
    Promise.all(Object.keys(PRECIOS_KPI).map(price => stripeLista('subscriptions', { price, status: 'all', 'expand[]': 'data.customer' }))),
    stripeLista('invoices', { status: 'paid', 'created[gte]': desdeS }),
    stripeLista('refunds', { 'created[gte]': desdeS, 'expand[]': 'data.charge' }),
    stripeLista('disputes', { 'created[gte]': desdeS }),
    stripeLista('checkout/sessions', { status: 'complete', 'created[gte]': desdeS }),
  ]);
  const subs = subsPorPrecio.flat().filter(s => !['incomplete', 'incomplete_expired'].includes(s.status)).map(s => {
    const it = s.items.data.find(i => PRECIOS_KPI[i.price.id]);
    const c = typeof s.customer === 'object' ? s.customer : null;
    return {
      id: s.id, plan: PRECIOS_KPI[it.price.id], monto: (it.price.unit_amount || 0) * (it.quantity || 1) / 100, moneda: it.price.currency.toUpperCase(),
      estado: s.status, inicio: s.start_date * 1000, finPrueba: s.trial_end ? s.trial_end * 1000 : null,
      baja: s.canceled_at ? s.canceled_at * 1000 : null, termino: s.ended_at ? s.ended_at * 1000 : null, cancelaAlFinal: !!s.cancel_at_period_end,
      motivo: s.cancellation_details?.feedback || null, comentario: s.cancellation_details?.comment || null,
      quien: c?.name || c?.email || 'Sin nombre', correo: c?.email || '',
    };
  });
  const subDe = f => { const x = f.subscription ?? f.parent?.subscription_details?.subscription; return typeof x === 'string' ? x : x?.id; };
  const porId = new Map(subs.map(s => [s.id, s]));
  const cobros = facturas.map(f => ({ s: porId.get(subDe(f)), f })).filter(x => x.s && x.f.amount_paid > 0).map(({ s, f }) => ({
    sub: s.id, plan: s.plan, t: (f.status_transitions?.paid_at || f.created) * 1000, monto: f.amount_paid / 100, moneda: f.currency.toUpperCase(),
    // la venta es el primer cobro con plata: al terminar la prueba, o al suscribirse si no tenía prueba; los demás, renovaciones
    nuevo: s.finPrueba ? Math.abs(f.created * 1000 - s.finPrueba) < 3 * 86400_000 : f.billing_reason === 'subscription_create',
  }));
  // quién ya pagaba antes del período: una consulta por suscripción que pudo haber pagado antes (pocas), no todas las facturas
  const antes = subs.filter(s => (s.finPrueba ?? s.inicio) < desde && (s.termino == null || s.termino > desde));
  const pagoAntes = (await Promise.all(antes.map(async s => {
    const q = new URLSearchParams({ subscription: s.id, status: 'paid', 'created[lt]': desdeS, limit: '3' });
    const r = await fetch('https://api.stripe.com/v1/invoices?' + q, { headers: { Authorization: 'Bearer ' + STRIPE_LECTURA }, signal: AbortSignal.timeout(15000) });
    return (await r.json()).data?.some(f => f.amount_paid > 0) ? s.id : null;
  }))).filter(Boolean);
  const datos = {
    subs, cobros, pagoAntes, sesiones: sesiones.map(x => ({ client_reference_id: x.client_reference_id, monto: (x.amount_total || 0) / 100, prueba_de: x.metadata?.prueba_de || null })),
    reembolsos: reembolsos.map(r => ({ t: r.created * 1000, monto: r.amount / 100, moneda: r.currency.toUpperCase(), motivo: r.reason || null, quien: r.charge?.billing_details?.email || r.charge?.billing_details?.name || '' })),
    disputas: disputas.map(d => ({ t: d.created * 1000, monto: d.amount / 100, moneda: d.currency.toUpperCase(), motivo: d.reason, estado: d.status })),
  };
  cacheKpis = { clave, hasta: Date.now() + 2 * 60_000, datos };
  return datos;
}

let cacheAllbase = { hasta: 0, clave: '', datos: null };
async function vistasAllbase(desde) {
  if (!ALLBASE_API_KEY) return { error: 'Las vistas y los comentarios no llegan porque falta la clave de Allbase. Crea una clave de API en Allbase, en la organización Jarvis Crea, y cárgala en Render como ALLBASE_API_KEY.' };
  const f = t => new Date(t - 3 * 3600_000).toISOString().slice(0, 10);
  const clave = f(desde);
  if (cacheAllbase.clave === clave && Date.now() < cacheAllbase.hasta) return cacheAllbase.datos;
  try {
    const r = await fetch(`${ALLBASE_URL}/api/v1/estadisticas?agente=${encodeURIComponent(ALLBASE_AGENTE)}&desde=${clave}&hasta=${f(Date.now())}`,
      { headers: { Authorization: 'Bearer ' + ALLBASE_API_KEY }, signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: 'Allbase: ' + (j.error || r.status) };
    cacheAllbase = { clave, hasta: Date.now() + 10 * 60_000, datos: j };
    return j;
  } catch (e) { return { error: 'Allbase no respondió: ' + e.message }; }
}

async function kpisCheckout(dias) {
  const ahora = Date.now(), desde = ahora - dias * 86400_000;
  const en = t => t != null && t >= desde && t <= ahora;
  const [stripe, allbase] = await Promise.all([
    STRIPE_LECTURA ? stripeCheckout(desde).catch(e => ({ error: e.message })) : { error: 'Falta STRIPE_LECTURA: las ventas no se ven.' },
    vistasAllbase(desde),
  ]);
  // recorrido de la página: visitantes de /checkout y cobros armados ahí que se completaron
  const evs = eventos().filter(e => e.t >= desde && e.p === '/checkout');
  const visitantes = new Set(evs.map(e => e.v));
  const completas = (stripe.sesiones || []).filter(s => /^checkout-/.test(s.client_reference_id || ''));

  let ventas = null;
  if (!stripe.error) {
    const { subs, cobros } = stripe;
    const planes = ['semanal', 'mensual', 'anual'].map(plan => {
      const S = subs.filter(s => s.plan === plan), C = cobros.filter(c => c.plan === plan && en(c.t));
      return {
        plan, moneda: S[0]?.moneda || C[0]?.moneda || '',
        pruebas: S.filter(s => s.finPrueba && en(s.inicio)).length,
        nuevas: C.filter(c => c.nuevo).length, renovaciones: C.filter(c => !c.nuevo).length,
        cobrado: C.reduce((a, c) => a + c.monto, 0),
        activas: S.filter(s => s.estado === 'active').length,
        // el cobro de la renovación falló: Stripe reintenta, pero hoy no pagan
        fallidas: S.filter(s => s.estado === 'past_due' || s.estado === 'unpaid').length,
        enPrueba: S.filter(s => s.estado === 'trialing').length,
      };
    });
    // ingreso por mes con los que pagan hoy y no pidieron la baja (el semanal ×52/12, el anual /12), por moneda; a precio de lista
    const mrr = {};
    for (const s of subs) if (s.estado === 'active' && !s.cancelaAlFinal) mrr[s.moneda] = (mrr[s.moneda] || 0) + s.monto / MESES_POR[s.plan];
    // churn: de los que pagaron en el período (o ya pagaban al empezarlo), cuántos cancelaron en él; las bajas en la prueba no cuentan
    const pagoEn = new Set(cobros.filter(c => en(c.t)).map(c => c.sub)), pagoAntes = new Set(stripe.pagoAntes);
    const pagaban = subs.filter(s => pagoEn.has(s.id) || (pagoAntes.has(s.id) && (s.baja == null || s.baja > desde)));
    const seFueron = pagaban.filter(s => en(s.baja));
    const bajas = subs.filter(s => en(s.baja)).sort((a, b) => b.baja - a.baja).map(s => ({
      quien: s.quien, plan: s.plan, t: s.baja, enPrueba: !!(s.finPrueba && s.baja < s.finPrueba), alFinal: s.cancelaAlFinal && !s.termino,
      motivo: s.motivo, comentario: s.comentario,
    }));
    // la entrada de 7 € es un pago único: no es una suscripción, sale de los cobros completos de /checkout
    const entrada = completas.filter(x => /^checkout-semana/.test(x.client_reference_id) && x.monto > 0);
    const siguieron = completas.filter(x => x.prueba_de).length;
    ventas = {
      entrada: { pagos: entrada.length, cobrado: entrada.reduce((a, x) => a + x.monto, 0), siguieron },
      planes, mrr, churn: { pagaban: pagaban.length, seFueron: seFueron.length },
      bajas, reembolsos: stripe.reembolsos.sort((a, b) => b.t - a.t), disputas: stripe.disputas,
      porDia: (() => {
        const dia = t => new Date(t - 3 * 3600_000).toISOString().slice(0, 10), m = {};
        for (let t = desde; t <= ahora; t += 86400_000) m[dia(t)] = { dia: dia(t), nuevas: 0, pruebas: 0 };
        for (const c of cobros) if (c.nuevo && m[dia(c.t)]) m[dia(c.t)].nuevas++;
        for (const s of subs) if (s.finPrueba && m[dia(s.inicio)]) m[dia(s.inicio)].pruebas++;
        return Object.values(m);
      })(),
    };
  }
  return {
    dias, desde, ahora,
    recorrido: { visitantes: visitantes.size, pruebas: completas.filter(s => s.monto === 0).length, pagos: completas.filter(s => s.monto > 0).length },
    ventas, stripeError: stripe.error || null,
    contenido: allbase.error ? null : allbase, allbaseError: allbase.error || null,
  };
}

// ---- acceso al panel: ?clave= una vez y queda una cookie ----
const firma = () => crypto.createHmac('sha256', PANEL_CLAVE || '-').update('panel').digest('hex').slice(0, 32);
function autorizado(req, url) {
  if (!PANEL_CLAVE) return false;
  if (url.searchParams.get('clave') === PANEL_CLAVE) return 'nueva';
  return (req.headers.cookie || '').split(/;\s*/).includes('panel=' + firma());
}

export async function seguimiento(req, res) {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/api/ev') {
    const c = await leerCuerpo(req, 40_000);
    res.writeHead(204); res.end();
    if (!c) return true;
    let j; try { j = JSON.parse(c); } catch { return true; }
    if (!/^[\w-]{6,40}$/.test(j.v || '') || !Array.isArray(j.e)) return true;
    const pais = limpio(req.headers['cf-ipcountry'] || '', 2);
    const filas = j.e.slice(0, 50).filter(e => TIPOS.has(e.tipo)).map(e => JSON.stringify({
      t: Math.min(Date.now(), Number(e.t) || Date.now()), v: j.v, s: limpio(j.s, 40), p: limpio(j.p, 80), tipo: e.tipo,
      d: JSON.stringify(e.d || {}).length <= 1500 ? (e.d || {}) : { cortado: true }, ...(pais ? { pais } : {}),
    }));
    if (filas.length) fs.appendFile(ARCHIVO, filas.join('\n') + '\n', () => {});
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/seguimiento.js') {
    const js = fs.readFileSync(path.join(RAIZ, 'seguimiento.js'), 'utf8').replace('__CLARITY_ID__', CLARITY_ID.replace(/\W/g, ''));
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(js); return true;
  }
  if (['/panel', '/api/panel', '/embudo', '/api/embudo', '/api/checkout-kpis'].includes(url.pathname)) {
    const ok = autorizado(req, url);
    if (!ok) { res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(PANEL_CLAVE ? 'Entra con /panel?clave=…' : 'Falta PANEL_CLAVE en el servidor.'); return true; }
    const seguro = req.headers['x-forwarded-proto'] === 'https' ? ' Secure;' : '';
    const galleta = ok === 'nueva' ? { 'Set-Cookie': `panel=${firma()}; Path=/; HttpOnly;${seguro} SameSite=Lax; Max-Age=31536000` } : {};
    if (url.pathname === '/panel' || url.pathname === '/embudo') {
      res.writeHead(200, { ...galleta, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
      res.end(fs.readFileSync(path.join(RAIZ, url.pathname === '/panel' ? 'panel.html' : 'embudo.html'))); return true;
    }
    const dias = Math.min(365, Math.max(1, +url.searchParams.get('dias') || 30));
    if (url.pathname === '/api/embudo') { json(res, 200, await embudo(dias)); return true; }
    if (url.pathname === '/api/checkout-kpis') { json(res, 200, await kpisCheckout(dias)); return true; }
    json(res, 200, await resumen(dias)); return true;
  }
  return false;
}
