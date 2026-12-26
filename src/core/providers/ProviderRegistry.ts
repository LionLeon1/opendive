import type { AppConfig, ProviderId, ProviderProfile } from '../../shared/types';
import { AnthropicProvider } from './AnthropicProvider';
import { GeminiProvider } from './GeminiProvider';
import { OpenAICompatibleProvider } from './OpenAICompatibleProvider';
import type { AIProvider, StreamOptions } from './types';

export const DEFAULT_PROVIDERS: Record<ProviderId, ProviderProfile> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    enabled: true,
    apiKey: '',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    supportsVision: true,
    priority: 1,
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    enabled: true,
    apiKey: '',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    supportsVision: true,
    priority: 2,
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic Claude',
    enabled: true,
    apiKey: '',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-20250514',
    supportsVision: true,
    priority: 3,
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter (200+ models)',
    enabled: true,
    apiKey: '',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
    supportsVision: true,
    priority: 4,
  },
  groq: {
    id: 'groq',
    name: 'Groq (Ultra-Fast)',
    enabled: true,
    apiKey: '',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'meta-llama/llama-4-scout-17b-16e-instruct',
    supportsVision: true,
    priority: 5,
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama (Local / Offline)',
    enabled: false,
    apiKey: '',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5vl:7b',
    supportsVision: true,
    priority: 6,
  },
  custom: {
    id: 'custom',
    name: 'Custom OpenAI-Compatible',
    enabled: false,
    apiKey: '',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'local-model',
    supportsVision: true,
    priority: 7,
  },
};

export function createProviderAdapter(
  profile: ProviderProfile,
  fetchImpl: typeof fetch = fetch,
): AIProvider {
  switch (profile.id) {
    case 'anthropic':
      return new AnthropicProvider(profile, fetchImpl);
    case 'gemini':
      return new GeminiProvider(profile, fetchImpl);
    case 'openai':
    case 'openrouter':
    case 'groq':
    case 'ollama':
    case 'custom':
      return new OpenAICompatibleProvider(profile, fetchImpl);
  }
}

export function isProfileReady(profile: ProviderProfile): boolean {
  if (!profile.enabled) return false;
  if (profile.id === 'ollama' || profile.id === 'custom') {
    return Boolean(profile.baseUrl && profile.model);
  }
  return Boolean(profile.apiKey.trim() && profile.model.trim());
}

export interface FailoverStreamMeta {
  providerId: ProviderId;
  model: string;
  failedOverFrom?: ProviderId;
}

/**
 * Resolves the primary provider and falls back automatically across configured
 * providers if the active provider fails before streaming begins (e.g., 429 / 5xx).
 */
export class ProviderRouter {
  private readonly fetchImpl: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetchImpl = fetchImpl;
  }

  getOrderedCandidates(config: AppConfig): ProviderProfile[] {
    const primary = config.providers[config.activeProvider];
    const list: ProviderProfile[] = [];

    if (primary && isProfileReady(primary)) {
      list.push(primary);
    }

    if (config.enableFailover) {
      const others = Object.values(config.providers)
        .filter((p) => p.id !== config.activeProvider && isProfileReady(p))
        .sort((a, b) => a.priority - b.priority);
      list.push(...others);
    }

    return list;
  }

  async *streamWithFailover(
    config: AppConfig,
    options: StreamOptions,
    onProviderSelected?: (meta: FailoverStreamMeta) => void,
  ): AsyncGenerator<string, void, unknown> {
    const candidates = this.getOrderedCandidates(config);
    if (candidates.length === 0) {
      throw new Error(
        'No AI provider is configured. Open Settings and add an API key (Gemini, OpenAI, Anthropic, OpenRouter, Groq) or enable Ollama.',
      );
    }

    const errors: string[] = [];
    let firstProvider: ProviderId | undefined;

    for (let i = 0; i < candidates.length; i++) {
      const profile = candidates[i];
      if (i === 0) firstProvider = profile.id;

      const adapter = createProviderAdapter(profile, this.fetchImpl);
      let emittedAnyToken = false;

      try {
        onProviderSelected?.({
          providerId: profile.id,
          model: profile.model,
          failedOverFrom: i > 0 ? firstProvider : undefined,
        });

        for await (const chunk of adapter.streamCompletion(options)) {
          emittedAnyToken = true;
          yield chunk;
        }
        return;
      } catch (err) {
        if (options.signal?.aborted) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${profile.id}: ${msg}`);
        // If tokens were already emitted & dispatched, do not replay with another provider
        if (emittedAnyToken) {
          throw err;
        }
      }
    }

    throw new Error(`All configured AI providers failed:\n${errors.join('\n')}`);
  }
}
