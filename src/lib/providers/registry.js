// Provider registry + fallback orchestration.
// Adding a new provider = drop a module next to this one that exports
// `meta` and `chat`, then register it in PROVIDERS below. Nothing else
// in the app needs to change.

import * as openai from './openai.js';
import * as anthropic from './anthropic.js';
import * as gemini from './gemini.js';
import * as ollama from './ollama.js';

export const PROVIDERS = {
  openai,
  anthropic,
  gemini,
  ollama,
};

export function listProviders() {
  return Object.values(PROVIDERS).map((p) => p.meta);
}

/**
 * Run a chat completion, honoring the active provider then the fallback
 * order. Only providers that are enabled (and have a key when required)
 * are attempted. Throws if every candidate fails.
 *
 * @returns {Promise<{text:string, provider:string, model:string, fellBack:boolean}>}
 */
export async function runChat({ settings, messages, signal }) {
  const order = buildOrder(settings);
  if (order.length === 0) {
    throw new Error(
      'No AI provider is configured. Open Settings and enable a provider with a valid key.'
    );
  }

  const errors = [];
  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    const mod = PROVIDERS[id];
    const config = settings.providers[id];
    try {
      const { text } = await mod.chat({ config, messages, signal });
      return { text, provider: id, model: config.model, fellBack: i > 0 };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      errors.push(`${id}: ${err.message}`);
      // try next in fallback order
    }
  }
  throw new Error('All providers failed →\n' + errors.join('\n'));
}

function buildOrder(settings) {
  const active = settings.activeProvider;
  const fallback = settings.fallbackOrder || [];
  const seen = new Set();
  const ordered = [];
  for (const id of [active, ...fallback]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const cfg = settings.providers[id];
    if (!cfg || !cfg.enabled) continue;
    if (PROVIDERS[id]?.meta.needsKey && !cfg.apiKey) continue;
    ordered.push(id);
  }
  return ordered;
}
