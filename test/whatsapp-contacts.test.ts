import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTopic, suggestGroupKind } from '../src/runtime/whatsapp-contacts.js';

test('los temas se comparan sin acentos ni mayúsculas', () => {
  assert.equal(normalizeTopic('  Edición '), 'edicion');
  assert.equal(normalizeTopic('MOhoveri'), 'mohoveri');
});

test('los grupos de boletines y medios se sugieren como bulletin', () => {
  assert.equal(suggestGroupKind('Boletines de prensa Navojoa'), 'bulletin');
  assert.equal(suggestGroupKind('Medios de comunicación Sonora'), 'bulletin');
  assert.equal(suggestGroupKind('Noticias de Navojoa'), 'bulletin');
  assert.equal(suggestGroupKind('642TEAM'), 'team');
  assert.equal(suggestGroupKind('Mohoveri HatBar x 642 Studio'), 'client');
  assert.equal(suggestGroupKind('642 Medios | News | Boletines'), 'bulletin');
  assert.equal(suggestGroupKind('Cumpleaños familia'), 'unknown');
  assert.equal(suggestGroupKind(null), 'unknown');
});
