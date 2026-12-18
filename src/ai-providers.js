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
  deepseek: {
    label: 'DeepSeek', short: 'DeepSeek', env: 'DEEPSEEK_API_KEY', modelEnv: 'DEEPSEEK_MODEL', kind: 'openai', format: 'object',
    base: 'https://api.deepseek.com', url: 'https://platform.deepseek.com/api_keys', suggest: /chat/i,
    free: 'No free tier, but very cheap (prepaid).',
  },
};

export const PROVIDER_IDS = Object.keys(AI_PROVIDERS);
