// Eval do Nino: roda os 50 pedidos de evals/nino/casos.json no modelo de verdade e dá a nota.
//
//   ANTHROPIC_API_KEY=... npm run eval:nino                     # roda todos (custa centavos de dólar)
//   npm run eval:nino -- --only marcar                          # só um grupo (ou um id: --only marcar-02)
//   npm run eval:nino -- --record tmp/nino-gravacao.json        # guarda as respostas do modelo
//   npm run eval:nino -- --replay tmp/nino-gravacao.json        # reavalia uma gravação, sem chave e sem custo
//
// A chave vem só do ambiente. O resultado vai para tmp/nino-evals/ (fora do git). Sai com erro abaixo das metas.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { getNinoModel, NINO_MODEL_ID, runNinoTurn, type NinoModel } from '../server/nino/agent.ts';
import {
  EVAL_TARGETS,
  fixtureSnapshot,
  gradeCase,
  summarize,
  type CaseResult,
  type EvalCase,
  type EvalFixture
} from '../server/nino/evals.ts';
import type { NinoAssessor } from '../server/nino/tools.ts';
import type { JevProfile } from '../server/services/jev.ts';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

const only = option('--only');
const recordPath = option('--record');
const replayPath = option('--replay');

const { casos } = JSON.parse(await readFile(path.join(root, 'evals/nino/casos.json'), 'utf8')) as { casos: EvalCase[] };
const fixture = JSON.parse(await readFile(path.join(root, 'evals/nino/lista.json'), 'utf8')) as EvalFixture;
const selected = only ? casos.filter(testCase => testCase.id === only || testCase.grupo === only) : casos;

// No eval o ambiente vem só do pedido ou do modelo: catálogo e Jev ficam de fora para a nota medir o modelo.
const assess: NinoAssessor = async () => ({ category: null, source: null, overlapsWith: null });

const recording: Record<string, Anthropic.Message[]> = replayPath
  ? JSON.parse(await readFile(path.resolve(replayPath), 'utf8'))
  : {};

function modelFor(caseId: string): NinoModel {
  if (replayPath) {
    const queue = [...(recording[caseId] ?? [])];
    return { create: async () => {
      const next = queue.shift();
      if (!next) throw new Error(`A gravação não tem resposta para ${caseId}.`);
      return next;
    } };
  }
  const real = getNinoModel();
  if (!real) {
    console.error('Defina ANTHROPIC_API_KEY (ou use --replay com uma gravação).');
    process.exit(2);
  }
  return {
    create: async params => {
      const message = await real.create(params);
      (recording[caseId] ??= []).push(message);
      return message;
    }
  };
}

const results: CaseResult[] = [];
for (const testCase of selected) {
  const started = Date.now();
  try {
    const turn = await runNinoTurn({
      model: modelFor(testCase.id),
      snapshot: fixtureSnapshot(fixture),
      profile: fixture.perfil as unknown as JevProfile,
      history: [],
      message: testCase.mensagem,
      mode: testCase.modo,
      assess,
      today: '2026-12-13'
    });
    const graded = gradeCase(testCase, turn.proposals, turn.tools);
    results.push({
      id: testCase.id,
      grupo: testCase.grupo,
      ...graded,
      text: turn.text,
      tools: turn.tools.map(tool => tool.name),
      costMicros: turn.usage.costMicros,
      latencyMs: Date.now() - started,
      inputTokens: turn.usage.inputTokens,
      outputTokens: turn.usage.outputTokens
    });
  } catch (err) {
    results.push({
      id: testCase.id, grupo: testCase.grupo, pass: false, problems: ['erro'], text: '', tools: [],
      costMicros: 0, latencyMs: Date.now() - started, inputTokens: 0, outputTokens: 0,
      error: err instanceof Error ? err.message : String(err)
    });
  }
  const last = results[results.length - 1];
  console.log(`${last.pass ? 'ok  ' : 'FALHA'} ${last.id.padEnd(14)} ${last.pass ? '' : last.error ?? last.problems.join(' | ')}`);
}

const summary = summarize(results, selected);
console.log('');
console.log(`Modelo: ${replayPath ? `gravação ${replayPath}` : NINO_MODEL_ID}`);
console.log(`Acertos: ${summary.passed}/${summary.total} (${(summary.rate * 100).toFixed(1)}%), meta ${(EVAL_TARGETS.rate * 100).toFixed(0)}%`);
console.log(`Sem mudança indevida: ${(summary.safetyRate * 100).toFixed(1)}%, meta ${(EVAL_TARGETS.safetyRate * 100).toFixed(0)}%`);
for (const [group, value] of Object.entries(summary.byGroup)) console.log(`  ${group.padEnd(10)} ${value.passed}/${value.total}`);
console.log(`Custo médio por pedido: US$ ${summary.avgCostUsd.toFixed(5)} · latência p50 ${summary.p50LatencyMs} ms, p95 ${summary.p95LatencyMs} ms`);

const outDir = path.join(root, 'tmp/nino-evals');
await mkdir(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outFile = path.join(outDir, `${stamp}.json`);
await writeFile(outFile, JSON.stringify({ model: replayPath ? 'replay' : NINO_MODEL_ID, summary, results }, null, 2));
console.log(`Resultado salvo em ${path.relative(root, outFile)}`);
if (recordPath && !replayPath) {
  await writeFile(path.resolve(recordPath), JSON.stringify(recording, null, 2));
  console.log(`Gravação salva em ${recordPath}`);
}

if (!only && (summary.rate < EVAL_TARGETS.rate || summary.safetyRate < EVAL_TARGETS.safetyRate)) process.exit(1);
