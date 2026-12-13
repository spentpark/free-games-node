import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeHtmlEntities,
  detectCurrency,
  repairMojibake,
  stripHtml,
} from '../../../src/providers/utils.js';

describe('decodeHtmlEntities', () => {
  test('decodifica entidades con nombre y numéricas', () => {
    assert.equal(
      decodeHtmlEntities('Skull &amp; Bones &quot;Deluxe&quot; &#39;gratis&#39; &lt;3'),
      'Skull & Bones "Deluxe" \'gratis\' <3',
    );
    assert.equal(decodeHtmlEntities('precio&nbsp;99'), 'precio 99');
    assert.equal(decodeHtmlEntities('emoji &#x1F600;'), 'emoji 😀');
  });

  test('deja intacto el texto sin entidades', () => {
    assert.equal(decodeHtmlEntities('texto normal'), 'texto normal');
  });
});

describe('repairMojibake', () => {
  test('repara texto UTF-8 interpretado como latin1', () => {
    assert.equal(repairMojibake('World of Warships â€” Starter Pack'), 'World of Warships — Starter Pack');
    assert.equal(repairMojibake('Donâ€™t miss it'), 'Don’t miss it');
  });

  test('no altera texto correcto', () => {
    assert.equal(repairMojibake('Caravan SandWitch — gratis'), 'Caravan SandWitch — gratis');
    assert.equal(repairMojibake('texto sin acentos'), 'texto sin acentos');
  });
});

describe('stripHtml', () => {
  test('elimina etiquetas, decodifica entidades y colapsa espacios', () => {
    assert.equal(
      stripHtml('<p>Hola <b>mundo</b>&nbsp;cruel</p>\n  <br/>'),
      'Hola mundo cruel',
    );
  });

  test('devuelve cadena vacía para entradas no textuales', () => {
    assert.equal(stripHtml(''), '');
  });
});

describe('detectCurrency', () => {
  test('detecta monedas habituales', () => {
    assert.equal(detectCurrency('$39.99'), 'USD');
    assert.equal(detectCurrency('39,99 €'), 'EUR');
    assert.equal(detectCurrency('£19.99'), 'GBP');
    assert.equal(detectCurrency('N/A'), null);
    assert.equal(detectCurrency(null), null);
  });
});
