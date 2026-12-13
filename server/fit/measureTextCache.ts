// Trecho do texto da página com as medidas (ou a descrição), guardado por pouco tempo depois de ler um link.
// Serve só à leitura com IA (POST /api/products/measurements): o texto da loja nunca vai ao navegador.
const TTL_MS = 30 * 60_000;
const LIMIT = 300;
const cache = new Map<string, { text: string; expires: number }>();

export function rememberMeasureText(normalizedUrl: string, text: string) {
  const now = Date.now();
  for (const [key, entry] of cache) if (entry.expires <= now) cache.delete(key);
  if (cache.size >= LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(normalizedUrl, { text, expires: now + TTL_MS });
}

export function recallMeasureText(normalizedUrl: string): string | null {
  const entry = cache.get(normalizedUrl);
  if (!entry || entry.expires <= Date.now()) return null;
  return entry.text;
}

/** Testes. */
export function clearMeasureTextCache() {
  cache.clear();
}
