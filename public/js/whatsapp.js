/*
 * Enlaces de WhatsApp (wa.me) a partir de teléfonos escritos "como se dicen" en Argentina.
 * WhatsApp exige el formato internacional: 54 + 9 + código de área sin 0 + número sin 15.
 *   "381 555-0102"        -> 5493815550102
 *   "0381 15 555-0102"    -> 5493815550102
 *   "+54 9 381 555-0102"  -> 5493815550102
 *   "+34 600 000 000"     -> 34600000000 (otros países: se respeta el número con +)
 * La usan el sitio público (botón de WhatsApp del salón) y el panel (mensajes a clientes).
 */
(function (root) {
  'use strict';

  /** Devuelve solo dígitos en formato internacional, o null si el número no parece válido. */
  function waNumber(phone) {
    var raw = String(phone || '').trim();
    var d = raw.replace(/\D/g, '');
    if (!d) return null;
    if (raw.charAt(0) !== '+' && d.indexOf('00') === 0) { d = d.slice(2); raw = '+' + d; }
    if (raw.charAt(0) === '+' && d.indexOf('54') !== 0) return d.length >= 8 ? d : null; // otro país
    if (d.indexOf('54') === 0 && d.length >= 12) {
      d = d.slice(2);
      if (d.charAt(0) === '9') d = d.slice(1);
    }
    if (d.charAt(0) === '0') d = d.slice(1);
    // Número nacional con el "15" de celular: área (2 a 4 dígitos) + 15 + número = 12 dígitos
    if (d.length === 12) {
      for (var a = 2; a <= 4; a++) {
        if (d.substr(a, 2) === '15') { d = d.slice(0, a) + d.slice(a + 2); break; }
      }
    }
    return d.length === 10 ? '549' + d : null;
  }

  /** Enlace que abre WhatsApp con el mensaje escrito (el envío lo confirma la persona). */
  function waLink(phone, text) {
    var n = waNumber(phone);
    if (!n) return null;
    return 'https://wa.me/' + n + (text ? '?text=' + encodeURIComponent(text) : '');
  }

  var api = { waNumber: waNumber, waLink: waLink };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.qlWhatsApp = api;
})(this);
