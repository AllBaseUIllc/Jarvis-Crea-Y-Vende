# Aviso de suscripción repetida antes de pagar Allbase Dopado

**Tarea:** quien entra a dopa.html elige un plan y paga, sin terminar con dos suscripciones por error; si quiere dos (otro Claude Code), puede.

**Recorrido hoy:** plan → Stripe (correo + tarjeta) → pago. 2 vistas, 1 clic + formulario de Stripe. Casos: Joan Piquer 2 en 1 min, Fray Ismael 2 en 2 min, Germán, Juan José, jared, Oscar.
**Recorrido nuevo:** plan → ventana «tu correo» (1 campo) → Stripe con el correo ya escrito. Si ese correo ya tiene una suscripción viva: aviso con dos opciones del mismo tamaño. Mismo tipeo total (el correo se escribe una vez, Stripe lo trae puesto).

## Referentes
- **Netflix / Spotify:** al registrarse con un correo que ya tiene cuenta, frenan antes del pago y ofrecen entrar a la cuenta. Bloquean; acá no se bloquea porque varias son válidas.
- **Stripe Checkout:** no avisa nada (Payment Links crea un cliente nuevo por pago). Por eso el aviso va antes de Stripe.
- **Shopify / Gumroad «ya compraste esto»:** aviso no bloqueante con «Comprar otra vez» y «Ver mi compra». Se adopta este.

## Estados
| Estado | Necesidad | Acción principal | Visible | Oculto |
|---|---|---|---|---|
| Correo | decir dónde le llega el acceso | Seguir al pago | 1 campo, plan elegido | todo lo demás |
| Revisando | saber que no se trabó | — | botón «Revisando…» | — |
| Ya tiene | decidir si quiere otra | Sumar otra / Ver la que tengo (iguales) | correo, cantidad, para qué sirve otra | fechas, montos de la otra (privacidad: cualquiera puede escribir un correo ajeno) |
| Correo inválido | corregir | Seguir al pago | causa | — |
| Falla de Stripe/red | pagar igual | — | nada: pasa directo a Stripe | aviso (no se pierde la venta por nuestra falla) |

## Textos
| Estado | Título | Enunciado | Botones |
|---|---|---|---|
| Correo | ¿A qué correo te enviamos el acceso? | Plan mensual · 7 días gratis. En el pago ya aparece escrito. | Seguir al pago |
| Ya tiene | Ya tienes Allbase Dopado con este correo | {correo} tiene 1 suscripción activa. Si quieres dopar otro Claude Code, suma otra; si no, revisa la que ya tienes. | Sumar otra suscripción · Ver la que ya tengo |
| Inválido | — | Escribe un correo válido, por ejemplo nombre@gmail.com. | — |

## Recorrido cognitivo
| Paso | ¿Sabe? | ¿Ve el control? | ¿Lo asocia? | ¿Avanza? | Problema / corrección |
|---|---|---|---|---|---|
| Elegir plan | sí | sí | sí | sí (se abre la ventana con el plan) | — |
| Escribir correo | sí, título pregunta | campo con foco | sí | sí, Stripe lo trae escrito | — |
| Ya tiene | sí | dos opciones iguales | «Sumar otra» = pagar otra | sí | quien pagó dos veces por error ve «Ver la que ya tengo» y no paga |

## Métrica
Suscripciones repetidas (mismo correo, creadas con menos de 1 hora de diferencia) por semana en Stripe: 6 personas del 30/11 al 8/12; objetivo 0. Además `datos/visitas.csv` registra «aviso-repetida», «sumo-otra» y «vio-la-suya».
