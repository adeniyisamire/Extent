// Provider registry, time limits, retry and fallback.
// To add a provider: write a module that exports `meta`, `chat` and
// `listModels`, then list it in PROVIDERS and in DEFAULT_SETTINGS.
import * as openai from './openai.js';
import * as anthropic from './anthropic.js';
import * as gemini from './gemini.js';
import * as ollama from './ollama.js';
import { ProviderError } from './util.js';

export const PROVIDERS = { openai, anthropic, gemini, ollama };
export const listProviders = () => Object.values(PROVIDERS).map((p) => p.meta);

// A model on the user's own computer may need minutes to load and read a page.
const LIMITS = { first: 120_000, slowFirst: 600_000, idle: 60_000, retry: 1_500 }; // milliseconds
const RETRY = new Set([429, 500, 502, 503, 504, 529]);

/** Providers to try, in order: the main one, then the others if fallback is on. */
export function buildOrder(s) {
  const ready = (id) => {
    const c = s.providers[id];
    return PROVIDERS[id] && c?.enabled && (!PROVIDERS[id].meta.needsKey || c.apiKey);
  };
  const ids = [...new Set([s.activeProvider, ...(s.fallbackOrder || []), ...Object.keys(PROVIDERS)])].filter(ready);
  return s.fallback === false ? ids.slice(0, 1) : ids;
}

/**
 * Streams one reply. Falls back only while nothing has been shown yet: once
 * text has arrived, a failure keeps that text and reports the interruption.
 * @returns {Promise<{text, provider, model, fellBack, cut, interrupted?}>}
 */
export async function runChat({ settings, messages, signal, onText = () => {}, limits = LIMITS }) {
  const order = buildOrder(settings);
  if (!order.length) throw new Error('No AI is set up yet. Open Settings to add one.');
  const errors = [];
  for (const [i, id] of order.entries()) {
    const config = settings.providers[id];
    for (let attempt = 0; attempt < 2; attempt++) {
      let text = '';
      try {
        const { cut } = await withTimeouts(PROVIDERS[id], { config, messages, signal }, limits, (t) => { text += t; onText(t); });
        if (!text.trim()) throw new ProviderError(`${PROVIDERS[id].meta.label} sent an empty reply.`);
        return { text, provider: id, model: config.model, fellBack: i > 0, cut };
      } catch (e) {
        if (signal?.aborted) return { text, provider: id, model: config.model, fellBack: i > 0, stopped: true };
        if (text.trim()) return { text, provider: id, model: config.model, fellBack: i > 0, interrupted: e.message };
        if (attempt === 0 && RETRY.has(e.status)) { await new Promise((r) => setTimeout(r, limits.retry)); continue; }
        errors.push(e.message);
        break;
      }
    }
  }
  throw new Error(errors.join('\n\n'));
}

async function withTimeouts(mod, args, limits, onText) {
  const timer = new AbortController();
  let id;
  const arm = (ms) => {
    clearTimeout(id);
    id = setTimeout(() => timer.abort(new ProviderError(`${mod.meta.label} stopped responding.`)), ms);
  };
  arm(mod.meta.slow ? limits.slowFirst ?? limits.first : limits.first);
  try {
    return await mod.chat({
      ...args,
      signal: args.signal ? AbortSignal.any([args.signal, timer.signal]) : timer.signal,
      onText: (t) => { arm(limits.idle); if (t) onText(t); },
    });
  } catch (e) {
    throw timer.signal.aborted ? timer.signal.reason : e;
  } finally {
    clearTimeout(id);
  }
}
