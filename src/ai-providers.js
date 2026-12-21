// AI services Tailor can use (Settings → Tailor (AI)). Claude has its own API; the others speak the OpenAI
// "chat completions" format at a fixed base URL (customers can't point the server at other hosts).
//
//   env        the server's key (.env / Vercel); customers can add their own in Settings (user-keys.js)
//   modelEnv   the server's default model for that service
//   format     schema = response_format json_schema (strict); object = json_object + the schema in the prompt
//   suggest    model IDs worth listing first (cheap / fast / free ones)
//   maxTokens  answer limit (default 8192); OpenAI's reasoning models count their thinking in it too
//   serial     tailor the resume after the letter, not at the same time (tight tokens-per-minute free limits)
//   free       what is free, as of December 2026 (check the provider: these change often)
//   serverOnly the administrator sets it up in .env; customers can't add their own key for it
//   listed     also shown in Settings → Gmail & account → Job-search API keys (not only on the Tailor page)
//
// `custom` is any OpenAI-compatible endpoint the ADMINISTRATOR names in .env (a company gateway, a proxy, a local
// model server). Only the server's environment can set its URL, so customers still can't point the server at other
// hosts. Read at call time by `customAi()`:
//   CUSTOM_AI_BASE_URL  https://…/v1 (https only; http only for localhost)
//   CUSTOM_AI_API_KEY   sent as "Authorization: Bearer …"
//   CUSTOM_AI_MODEL     the model ID
//   CUSTOM_AI_WIRE      chat (POST /chat/completions, default) or responses (POST /responses)
//   CUSTOM_AI_EFFORT    optional reasoning effort: low, medium or high
//   CUSTOM_AI_HEADERS   optional JSON object of extra headers, e.g. {"x-team":"jobs"}
//   CUSTOM_AI_FORMAT    schema (JSON schema, default) or object (JSON mode + the schema in the prompt)
//   CUSTOM_AI_LABEL     the name Settings shows (default "Custom AI")

export const AI_PROVIDERS = {
  anthropic: {
    label: 'Claude (Anthropic)', short: 'Claude', env: 'ANTHROPIC_API_KEY', modelEnv: 'ANTHROPIC_MODEL', kind: 'anthropic',
    url: 'https://platform.claude.com/settings/keys',
    free: 'No free tier: prepaid credits (about 1–5¢ a job).',
  },
  gemini: {
    label: 'Gemini (Google)', short: 'Gemini', env: 'GEMINI_API_KEY', modelEnv: 'GEMINI_MODEL', kind: 'openai', format: 'schema',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai', url: 'https://aistudio.google.com/apikey', suggest: /flash/i,
    free: 'Free tier with a Google AI Studio key, no card: Flash and Flash-Lite models, small daily limits. On the free tier Google may use prompts to improve its products.',
  },
  groq: {
    label: 'Groq', short: 'Groq', env: 'GROQ_API_KEY', modelEnv: 'GROQ_MODEL', kind: 'openai', format: 'object', maxTokens: 4096, serial: true,
    base: 'https://api.groq.com/openai/v1', url: 'https://console.groq.com/keys', suggest: /gpt-oss|llama|qwen|kimi/i,
    free: 'Free plan, no card: open models (GPT-OSS, Llama, Qwen…), very fast, daily token limits.',
  },
  openrouter: {
    label: 'OpenRouter', short: 'OpenRouter', env: 'OPENROUTER_API_KEY', modelEnv: 'OPENROUTER_MODEL', kind: 'openai', format: 'object',
    base: 'https://openrouter.ai/api/v1', url: 'https://openrouter.ai/keys', suggest: /:free$/i, freeList: true,
    free: 'One key for hundreds of models (GPT, Grok, Gemini, Llama…). Models ending in ":free" cost nothing: 50 requests a day, 1,000 after buying $10 of credits. Some free models keep prompts for training.',
  },
  // APIKey.fan (2026-12-21 user request "add apikey.fan/keys -> api key in job search api keys"): an AI API relay,
  // one key for Claude, GPT, Gemini, DeepSeek and Grok models; OpenAI-compatible at api.apikey.fan/v1. Its key page
  // is apikey.fan/keys. Format from its home page (endpoints + /v1/chat/completions); NOT tested with a live key.
  apikeyfan: {
    label: 'APIKey.fan', short: 'APIKey.fan', env: 'APIKEYFAN_API_KEY', modelEnv: 'APIKEYFAN_MODEL', kind: 'openai', format: 'schema',
    maxTokens: 16000, base: 'https://api.apikey.fan/v1', url: 'https://apikey.fan/keys', suggest: /sonnet|flash|mini|sol/i, listed: true,
    free: 'Pay as you go: prepaid credits that don\'t expire. One key for Claude, GPT, Gemini, DeepSeek and Grok models.',
  },
  openai: {
    label: 'ChatGPT (OpenAI)', short: 'ChatGPT', env: 'OPENAI_API_KEY', modelEnv: 'OPENAI_MODEL', kind: 'openai', format: 'schema',
    tokens: 'max_completion_tokens', maxTokens: 16000, base: 'https://api.openai.com/v1', url: 'https://platform.openai.com/api-keys', suggest: /mini|nano/i,
    free: 'No free credits for new API accounts (prepaid, $5 minimum). A ChatGPT Plus plan doesn\'t include API use.',
  },
  xai: {
    label: 'Grok (xAI)', short: 'Grok', env: 'XAI_API_KEY', modelEnv: 'XAI_MODEL', kind: 'openai', format: 'schema',
    base: 'https://api.x.ai/v1', url: 'https://console.x.ai', suggest: /fast|mini/i,
    free: 'No free tier now: the old monthly free credits ended. Prepaid.',
  },
  mistral: {
    label: 'Mistral', short: 'Mistral', env: 'MISTRAL_API_KEY', modelEnv: 'MISTRAL_MODEL', kind: 'openai', format: 'schema',
    base: 'https://api.mistral.ai/v1', url: 'https://console.mistral.ai/api-keys', suggest: /small|medium/i,
    free: 'Check the console for a free "Experiment" plan (prompts may be used for training there); otherwise prepaid.',
  },
  custom: {
    label: 'Custom AI (OpenAI-compatible)', short: 'Custom AI', env: 'CUSTOM_AI_API_KEY', modelEnv: 'CUSTOM_AI_MODEL', kind: 'openai',
    format: 'schema', maxTokens: 16000, serverOnly: true, url: '',
    free: 'Set up by the administrator: an OpenAI-compatible service named in the server settings.',
  },
  deepseek: {
    label: 'DeepSeek', short: 'DeepSeek', env: 'DEEPSEEK_API_KEY', modelEnv: 'DEEPSEEK_MODEL', kind: 'openai', format: 'object',
    base: 'https://api.deepseek.com', url: 'https://platform.deepseek.com/api_keys', suggest: /chat/i,
    free: 'No free tier, but very cheap (prepaid).',
  },
};

export const PROVIDER_IDS = Object.keys(AI_PROVIDERS);

const RESERVED_HEADERS = /^(authorization|content-type|content-length|host|cookie|connection|transfer-encoding)$/i;
/** The administrator's custom endpoint from the environment, or { error } when it isn't usable. */
export function customAi(env = process.env) {
  const raw = String(env.CUSTOM_AI_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return { error: 'CUSTOM_AI_BASE_URL is not set in the server settings.' };
  let u;
  try { u = new URL(raw); } catch { return { error: 'CUSTOM_AI_BASE_URL is not a URL.' }; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return { error: 'CUSTOM_AI_BASE_URL must start with https://.' };
  if (u.username || u.password || u.search || u.hash) return { error: 'CUSTOM_AI_BASE_URL must be a plain base URL (no login, ? or #).' };
  const wire = String(env.CUSTOM_AI_WIRE || 'chat').trim().toLowerCase();
  if (!['chat', 'responses'].includes(wire)) return { error: 'CUSTOM_AI_WIRE must be chat or responses.' };
  const effort = String(env.CUSTOM_AI_EFFORT || '').trim().toLowerCase();
  if (effort && !['minimal', 'low', 'medium', 'high', 'xhigh'].includes(effort)) return { error: 'CUSTOM_AI_EFFORT must be low, medium or high.' };
  const format = String(env.CUSTOM_AI_FORMAT || 'schema').trim().toLowerCase();
  if (!['schema', 'object'].includes(format)) return { error: 'CUSTOM_AI_FORMAT must be schema or object.' };
  let headers = {};
  if (String(env.CUSTOM_AI_HEADERS || '').trim()) {
    try { headers = JSON.parse(env.CUSTOM_AI_HEADERS); } catch { return { error: 'CUSTOM_AI_HEADERS must be a JSON object.' }; }
    if (!headers || typeof headers !== 'object' || Array.isArray(headers)) return { error: 'CUSTOM_AI_HEADERS must be a JSON object.' };
    for (const [k, v] of Object.entries(headers)) {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(k) || RESERVED_HEADERS.test(k) || typeof v !== 'string' || /[\r\n]/.test(v)) {
        return { error: `CUSTOM_AI_HEADERS: "${k.slice(0, 40)}" can't be sent (plain names and text values only; not Authorization, Host…).` };
      }
    }
  }
  const label = String(env.CUSTOM_AI_LABEL || '').trim().slice(0, 40);
  return { base: raw, wire, effort, format, headers, ...(label && { label, short: label }) };
}

/** A service's settings, with the administrator's custom endpoint filled in for `custom`. */
export function providerInfo(pid) {
  const p = AI_PROVIDERS[pid];
  if (!p || pid !== 'custom') return p;
  const c = customAi();
  const label = String(process.env.CUSTOM_AI_LABEL || '').trim().slice(0, 40);
  const named = label ? { label, short: label } : {};
  return c.error ? { ...p, ...named, error: c.error } : { ...p, ...c, ...named };
}
