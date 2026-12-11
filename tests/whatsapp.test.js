'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { waNumber, waLink } = require('../public/js/whatsapp.js');

test('WhatsApp: números argentinos escritos de distintas formas', () => {
  const casos = {
    '381 555-0102': '5493815550102',
    '(381) 555-0102': '5493815550102',
    '0381 15 555-0102': '5493815550102',
    '381 15 555-0102': '5493815550102',
    '+54 9 381 555-0102': '5493815550102',
    '+54 381 555-0102': '5493815550102',
    '54 9 381 5550102': '5493815550102',
    '11 15 2345-6789': '5491123456789',
    '011 2345-6789': '5491123456789',
    '3863 15 41-2345': '5493863412345',
    '+34 600 000 000': '34600000000',
  };
  for (const [entrada, esperado] of Object.entries(casos)) assert.equal(waNumber(entrada), esperado, entrada);
});

test('WhatsApp: números incompletos no generan enlace', () => {
  assert.equal(waNumber(''), null);
  assert.equal(waNumber('555-0102'), null);
  assert.equal(waLink('123', 'hola'), null);
});

test('WhatsApp: el mensaje va codificado en el enlace', () => {
  assert.equal(waLink('381 555-0102', 'Hola, ¿qué tal? Saldo: $ 10.000'),
    'https://wa.me/5493815550102?text=Hola%2C%20%C2%BFqu%C3%A9%20tal%3F%20Saldo%3A%20%24%2010.000');
});
