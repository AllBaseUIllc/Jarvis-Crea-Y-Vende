# Jarvis Crea y Vende

Página de planes (a.html, con los links de pago de Stripe). b.html es la propuesta alternativa.

Se publica con `node servidor.mjs` (Node 20, sin dependencias): sirve la carpeta y la oferta por correo.

## Descuento por correo
En a.html la persona deja su correo y pasa a descuento.html: Estándar, Premium y Max con descuento durante 20 minutos (Ultra no).
Los correos quedan en `datos/correos.csv`. Una oferta por correo: si vuelve a pedirla, ve la misma (vencida o no).

Variables: `DESCUENTO_PORCENTAJE` (10), `DESCUENTO_MINUTOS` (20), `STRIPE_SECRET_KEY`, `STRIPE_CUPON`.
Para que Stripe cobre el descuento: crear en Stripe un cupón del mismo porcentaje limitado a los productos de Estándar,
Premium y Max, y en esos tres links de pago activar "Permitir códigos de promoción". El servidor crea un código por correo
que Stripe vence a los 20 minutos y acepta una sola vez, y lo deja cargado en el pago (`prefilled_promo_code`).
