import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RANDOM_COUNT,
  extractMetadataAndSections,
  parseArgs,
  parseSlugsFromReadme,
  resolveSlug,
  selectRandomSlugs,
} from '../scripts/fetch-design-refs.mjs';

test('parseArgs aplica padrão de 3 aleatórios quando nenhum slug é indicado', () => {
  const opts = parseArgs([]);
  assert.deepEqual(opts.picks, []);
  assert.equal(opts.randomCount, DEFAULT_RANDOM_COUNT);
  assert.equal(opts.list, false);
  assert.equal(opts.full, false);
  assert.deepEqual(opts.sections, []);
  assert.equal(opts.noSave, false);
  assert.equal(opts.help, false);
});

test('parseArgs interpreta posicionais, --pick, --random/--count, --sections, --list e --full', () => {
  const pos = parseArgs(['anthropic', 'linear']);
  assert.deepEqual(pos.picks, ['anthropic', 'linear']);
  assert.equal(pos.randomCount, 0);

  const combined = parseArgs(['--pick', 'a,b', '--pick=c', '--random', '2']);
  assert.deepEqual(combined.picks, ['a', 'b', 'c']);
  assert.equal(combined.randomCount, 2);

  const randomOnly = parseArgs(['--random', '5']);
  assert.deepEqual(randomOnly.picks, []);
  assert.equal(randomOnly.randomCount, 5);

  const withFlags = parseArgs([
    '--count=4',
    '--sections',
    'Layout,Components',
    '--list',
    '--full',
    '--no-save',
  ]);
  assert.equal(withFlags.randomCount, 4);
  assert.deepEqual(withFlags.sections, ['Layout', 'Components']);
  assert.equal(withFlags.list, true);
  assert.equal(withFlags.full, true);
  assert.equal(withFlags.noSave, true);
});

test('parseArgs rejeita valores inválidos em --random / --count', () => {
  assert.throws(() => parseArgs(['--random', '-1']), /Valor inválido/);
  assert.throws(() => parseArgs(['--random', 'abc']), /Valor inválido/);
  assert.throws(() => parseArgs(['--count=1.5']), /Valor inválido/);
});

test('resolveSlug resolve match exato, case-insensitive, sufixo de domínio e prefixo único', () => {
  const catalog = ['airbnb', 'anthropic', 'figma', 'linear.app', 'notion', 'stripe'];

  assert.equal(resolveSlug('anthropic', catalog), 'anthropic');
  assert.equal(resolveSlug('AirBnb', catalog), 'airbnb');
  assert.equal(resolveSlug('linear', catalog), 'linear.app');
  assert.equal(resolveSlug('str', catalog), 'stripe');
});

test('resolveSlug sugere próximos e rejeita path traversal', () => {
  const catalog = ['anthropic', 'linear.app', 'notion', 'stripe', 'supabase'];

  assert.throws(() => resolveSlug('linearx', catalog), /Sugestões próximas: linear\.app/);
  assert.throws(() => resolveSlug('xyz_inexistente', catalog), /não encontrado/);
  assert.throws(() => resolveSlug('../secret', catalog), /inseguro/);
  assert.throws(() => resolveSlug('foo/bar', catalog), /inseguro/);
  assert.throws(() => resolveSlug('..', catalog), /inseguro/);
  assert.throws(() => resolveSlug('.', catalog), /inseguro/);
});

test('selectRandomSlugs respeita exclusões, unicidade e contagem', () => {
  const catalog = ['a', 'b', 'c', 'd', 'e'];
  const selected = selectRandomSlugs(catalog, 3, ['b', 'd']);

  assert.equal(selected.length, 3);
  assert.equal(new Set(selected).size, 3);
  assert.ok(!selected.includes('b'));
  assert.ok(!selected.includes('d'));
  assert.deepEqual(selected.slice().sort(), ['a', 'c', 'e']);

  assert.deepEqual(selectRandomSlugs(catalog, 0, ['a']), []);
  assert.equal(selectRandomSlugs(['a', 'b'], 5, ['a']).length, 1);
});

test('parseSlugsFromReadme extrai slugs locais e do getdesign.md, e ignora outras URLs externas', () => {
  const sample = `
- [**Anthropic**](design-md/anthropic/DESIGN.md)
- [**Linear**](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/linear.app/DESIGN.md)
- [**Claude**](https://getdesign.md/claude/design-md)
- [**Fake External**](https://example.com/design-md/evil/DESIGN.md)
- [**Duplicado**](design-md/anthropic/DESIGN.md)
`;

  const slugs = parseSlugsFromReadme(sample);
  assert.deepEqual(slugs, ['anthropic', 'claude', 'linear.app']);
  assert.deepEqual(parseSlugsFromReadme('- [x](https://getdesign.md/../design-md) [y](https://evil.example/getdesign.md/a/design-md)'), []);
});

test('extractMetadataAndSections lê description e faixas de linha ignorando # no frontmatter', () => {
  const markdown = [
    '---',
    'name: Exemplo',
    '# Comentario no frontmatter com ## falso',
    'description: "Editorial quente com ritmo claro"',
    '---',
    '',
    '# Titulo principal',
    '',
    '## Overview',
    'Texto inicial.',
    '',
    '## Layout',
    '```markdown',
    '## Subtitulo em codigo nao deve quebrar',
    '```',
    '### Grid',
    'Detalhes de grade.',
    '## Components',
    'Botões e cartões.',
  ].join('\n');

  const meta = extractMetadataAndSections(markdown);
  assert.equal(meta.description, 'Editorial quente com ritmo claro');
  assert.equal(meta.lineCount, 19);
  assert.equal(meta.sections.length, 3);

  assert.equal(meta.sections[0].title, 'Overview');
  assert.equal(meta.sections[0].startLine, 9);
  assert.equal(meta.sections[0].endLine, 11);

  assert.equal(meta.sections[1].title, 'Layout');
  assert.equal(meta.sections[1].startLine, 12);
  assert.equal(meta.sections[1].endLine, 17);
  assert.ok(meta.sections[1].content.includes('### Grid'));

  assert.equal(meta.sections[2].title, 'Components');
  assert.equal(meta.sections[2].startLine, 18);
  assert.equal(meta.sections[2].endLine, 19);
});
