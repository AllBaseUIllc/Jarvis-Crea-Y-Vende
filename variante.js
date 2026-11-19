// Marca cada pago de Stripe con la variante de la landing (landing-a / landing-b) para comparar el A/B.
// En Stripe aparece como client_reference_id del pago.
(function () {
  var v = /\/b\.html$/.test(location.pathname) ? 'b' : 'a';
  document.querySelectorAll('a[href^="https://buy.stripe.com/"]').forEach(function (a) {
    var u = new URL(a.href);
    u.searchParams.set('client_reference_id', 'landing-' + v);
    a.href = u.toString();
  });
})();
