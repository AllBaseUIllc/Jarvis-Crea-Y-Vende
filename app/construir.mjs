// La app de Pablo es una ventana que abre /embudo en producción; con ?app=1 las páginas suman la barra de abajo (barra-app.js).
// La clave del panel la pone GitHub al compilar (no está en el repositorio): con ?clave= el servidor deja su cookie.
//   SERVIDOR=https://… PANEL_CLAVE=… node construir.mjs
import fs from 'node:fs';

const SERVIDOR = (process.env.SERVIDOR || 'https://jarvis-crea-y-vende.onrender.com').replace(/\/$/, '');
const { PANEL_CLAVE } = process.env;
if (!PANEL_CLAVE) throw new Error('Falta PANEL_CLAVE.');
const config = JSON.parse(fs.readFileSync('capacitor.config.json', 'utf8'));
config.server = { url: `${SERVIDOR}/embudo?app=1&clave=${encodeURIComponent(PANEL_CLAVE)}` };
fs.writeFileSync('capacitor.config.json', JSON.stringify(config, null, 2) + '\n');
// Capacitor pide una carpeta web aunque la app abra el sitio
fs.mkdirSync('www', { recursive: true });
fs.writeFileSync('www/index.html', '<!doctype html><meta charset="utf-8"><title>Allbase Dopado</title>');
console.log('app lista ·', SERVIDOR + '/embudo');
