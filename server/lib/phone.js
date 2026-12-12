'use strict';
/** Comparación de teléfonos por sus dígitos: "(381) 512-3456", "381 512 3456" y "3815123456" son el mismo. */

const SEPARATORS = [' ', '-', '(', ')', '+', '.', '/'];

/** Expresión SQL que deja solo los dígitos de una columna de teléfono. */
function digitsSql(column) {
  return SEPARATORS.reduce((sql, ch) => `replace(${sql},'${ch}','')`, column);
}

const digits = (s) => String(s || '').replace(/\D/g, '');

/** Clientes con el mismo teléfono (comparando solo dígitos). */
function findClientsByPhone(db, phone, excludeId = null) {
  const d = digits(phone);
  if (!d) return Promise.resolve([]);
  return db.all(`SELECT id, full_name, phone FROM clients WHERE ${digitsSql('phone')} = ? AND (? IS NULL OR id <> ?) ORDER BY id`, d, excludeId, excludeId);
}

module.exports = { digitsSql, digits, findClientsByPhone };
