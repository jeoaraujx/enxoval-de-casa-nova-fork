// Meu condomínio: regras puras (código de convite, contato do prestador, apelido). Rodar: node --import tsx --test tests/condo.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONDO_SERVICES,
  INVITE_CODE_ALPHABET,
  INVITE_CODE_LENGTH,
  contactError,
  contactLink,
  formatInviteCode,
  isCondoService,
  normalizeInviteCode,
} from '../shared/condo.ts';
import { generateInviteCode } from '../server/condo/code.ts';
import { parseNickname } from '../server/condo/routes.ts';
import { condoInviteText, condoInviteUrl, isCondoPath, whatsappShareUrl } from '../src/condo/invite.ts';

test('código de convite: 8 caracteres do alfabeto sem ambíguos, sorteio criptográfico', () => {
  assert.equal(INVITE_CODE_LENGTH, 8);
  for (const ambiguous of ['0', 'O', '1', 'I', 'L']) assert.ok(!INVITE_CODE_ALPHABET.includes(ambiguous), ambiguous);
  const seen = new Set();
  for (let index = 0; index < 500; index++) {
    const code = generateInviteCode();
    assert.match(code, /^[A-Z2-9]{8}$/);
    for (const char of code) assert.ok(INVITE_CODE_ALPHABET.includes(char));
    seen.add(code);
  }
  assert.equal(seen.size, 500, 'sem repetição em 500 sorteios');
  // Usa toda a faixa do alfabeto (primeiro e último caractere).
  assert.equal(generateInviteCode(() => 0), 'AAAAAAAA');
  assert.equal(generateInviteCode((max) => max - 1), '99999999');
});

test('código digitado: aceita minúsculas, espaços e hífen; recusa forma errada', () => {
  assert.equal(normalizeInviteCode('abcd-ef23'), 'ABCDEF23');
  assert.equal(normalizeInviteCode(' AB CD EF 23 '), 'ABCDEF23');
  assert.equal(formatInviteCode('ABCDEF23'), 'ABCD-EF23');
  for (const bad of ['', 'ABCDEF2', 'ABCDEF234', 'ABCDEF20', 'ABCDEFO3', 'ABCD_EF23', 'ÁBCDEF23', null, 123, 'A'.repeat(41)]) {
    assert.equal(normalizeInviteCode(bad), null, String(bad));
  }
});

test('contato: link só quando é claramente telefone ou https', () => {
  assert.deepEqual(contactLink('(71) 99876-5432'), { kind: 'phone', text: '(71) 99876-5432', href: 'tel:+5571998765432' });
  assert.deepEqual(contactLink('71 3333-4444'), { kind: 'phone', text: '71 3333-4444', href: 'tel:+557133334444' });
  assert.equal(contactLink('+55 11 91234-5678').href, 'tel:+5511912345678');
  assert.equal(contactLink('5511912345678').href, 'tel:+5511912345678');
  assert.equal(contactLink('9876-5432').kind, 'text', 'sem DDD não vira link');
  assert.equal(contactLink('123').kind, 'text');
  assert.equal(contactLink('4411912345678').kind, 'text', '13 dígitos sem +55 não vira link');

  assert.deepEqual(contactLink('https://vidracaria.example.com/orcamento'), { kind: 'url', text: 'https://vidracaria.example.com/orcamento', href: 'https://vidracaria.example.com/orcamento' });
  for (const notLink of ['http://vidracaria.example.com', 'https://user:senha@example.com', 'https://localhost', 'https://192.168.0.1',
    'https://example.com:8080', 'javascript:alert(1)', 'www.example.com', 'https://exa mple.com', 'Ligar para o Zé']) {
    assert.equal(contactLink(notLink).href, undefined, notLink);
  }
  assert.deepEqual(contactLink('@vidracaria.boa'), { kind: 'handle', text: '@vidracaria.boa' });
});

test('contato: validação de tamanho e de caracteres', () => {
  assert.equal(contactError('(71) 99876-5432'), null);
  assert.equal(contactError('@moveis_sob_medida'), null);
  assert.match(contactError(''), /Informe/);
  assert.match(contactError(undefined), /Informe/);
  assert.match(contactError('x'.repeat(121)), /120/);
  assert.match(contactError('<script>'), /caracteres/);
  assert.match(contactError('abc\u0000'), /caracteres/);
  assert.match(contactError('abc\u202Edef'), /caracteres/);
  assert.match(contactError('javascript:alert(1)'), /telefone/);
});

test('apelido: opcional, curto e sem e-mail', () => {
  assert.equal(parseNickname(undefined), null);
  assert.equal(parseNickname('   '), null);
  assert.equal(parseNickname('  Ana   do 302 '), 'Ana do 302');
  assert.throws(() => parseNickname('ana@example.com'), /apelido/);
  assert.throws(() => parseNickname('x'.repeat(31)), /30/);
  assert.throws(() => parseNickname(42), /apelido/);
});

test('tipos de serviço: lista fixa', () => {
  assert.equal(CONDO_SERVICES.length, 13);
  assert.ok(isCondoService('box'));
  assert.ok(isCondoService('outro'));
  assert.ok(!isCondoService('encanador'));
});

test('convite: link do app com o código, texto pronto e WhatsApp', () => {
  assert.equal(condoInviteUrl('ABCDEF23', 'https://casamia.example'), 'https://casamia.example/app/condominio?codigo=ABCDEF23');
  const text = condoInviteText('Residencial Flores', 'ABCDEF23', 'https://casamia.example');
  assert.match(text, /Residencial Flores/);
  assert.match(text, /ABCD-EF23/);
  assert.ok(text.endsWith('https://casamia.example/app/condominio?codigo=ABCDEF23'));
  assert.ok(!text.includes('\u2014'), 'sem travessão');
  assert.equal(whatsappShareUrl('Oi & tchau'), 'https://wa.me/?text=Oi%20%26%20tchau');
  assert.ok(isCondoPath('/app/condominio'));
  assert.ok(isCondoPath('/app/abc/condominio/'));
  assert.ok(!isCondoPath('/app/condominio/x'));
  assert.ok(!isCondoPath('/condominio'));
});
