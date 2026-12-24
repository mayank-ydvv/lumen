import type { AiProvider } from '../ipc/ai';

export type Company = Exclude<AiProvider, 'ollama'>;

interface About {
  name: string;
  /** Where one makes a key. */
  keys: string;
  /** Cost, and what the company does with the text. Read in its own documents on 2026-12-24. */
  note: string;
  /** Said again before every question, if the company may learn from it. */
  before?: string;
}

/** Most helpful first for someone without a key. */
export const COMPANIES: Record<Company, About> = {
  google: {
    name: 'Google Gemini',
    keys: 'https://aistudio.google.com/apikey',
    note: 'Has a free tier. There Google may use what you send to improve its products, and people may read it. Google asks for an age of 18 or more.',
    before:
      'On Google’s free tier, Google may use this text to improve its products, and people may read it.',
  },
  groq: {
    name: 'Groq',
    keys: 'https://console.groq.com/keys',
    note: 'Has a free tier. Groq says it doesn’t keep what you send, except up to 30 days to look into errors or misuse.',
  },
  openRouter: {
    name: 'OpenRouter',
    keys: 'https://openrouter.ai/settings/keys',
    note: 'Passes your question on to the company that runs the model. Lumen asks only for ones that don’t learn from it. With a free model (its name ends in “free”) that can’t be asked.',
  },
  openAi: {
    name: 'OpenAI',
    keys: 'https://platform.openai.com/settings/organization/api-keys',
    note: 'You pay for what you use, apart from a ChatGPT plan. OpenAI says it doesn’t train on it, and keeps it up to 30 days.',
  },
  claude: {
    name: 'Claude',
    keys: 'https://platform.claude.com/settings/keys',
    note: 'You pay for what you use, with an account in the Claude Console.',
  },
  mistral: {
    name: 'Mistral',
    keys: 'https://admin.mistral.ai/organization/api-keys',
    note: 'Mistral may train on what you send, unless you switch that off in your account there.',
    before: 'Mistral may train on this text, unless you switched that off in your account there.',
  },
  deepSeek: {
    name: 'DeepSeek',
    keys: 'https://platform.deepseek.com/api_keys',
    note: 'You pay for what you use. Read DeepSeek’s privacy policy to see what it does with your text.',
  },
  xai: {
    name: 'xAI (Grok)',
    keys: 'https://console.x.ai/team/default/api-keys',
    note: 'You pay for what you use. xAI says it doesn’t train on it unless you allow that, and keeps it 30 days.',
  },
};

export const COMPANY_OPTIONS = (Object.keys(COMPANIES) as Company[]).map((value) => ({
  value,
  label: COMPANIES[value].name,
}));

export const isCompany = (value: string): value is Company => value in COMPANIES;

/** What to say before a question goes to this model; `null` if there is nothing special. */
export function warning(to: Company, model: string): string | null {
  if (to === 'openRouter' && model.endsWith('free')) {
    return 'This is a free model: the company that runs it may learn from this text.';
  }
  return COMPANIES[to].before ?? null;
}
