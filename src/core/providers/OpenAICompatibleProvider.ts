import type { ProviderId, ProviderProfile } from '../../shared/types';
import {
  parseSSEStream,
  type AIProvider,
  type ChatMessage,
  type ConnectionTestResult,
  type StreamOptions,
} from './types';

/**
 * Unified streaming adapter for OpenAI, OpenRouter, Groq, Ollama, LM Studio,
 * DeepSeek, xAI, Together, and any custom OpenAI-compatible Chat Completions endpoint.
 */
export class OpenAICompatibleProvider implements AIProvider {
  public readonly id: ProviderId;
  public readonly model: string;
  public readonly supportsVision: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(profile: ProviderProfile, fetchImpl: typeof fetch = fetch) {
    this.id = profile.id;
    this.model = profile.model;
    this.supportsVision = profile.supportsVision;
    this.apiKey = profile.apiKey.trim();
    this.baseUrl = (profile.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    } else if (this.id === 'ollama') {
      headers['Authorization'] = 'Bearer ollama';
    }
    if (this.id === 'openrouter') {
      headers['HTTP-Referer'] = 'https://github.com/LionLeon1/opendive';
      headers['X-Title'] = 'OpenDive Desktop Agent';
    }
    return headers;
  }

  private formatMessage(msg: ChatMessage): Record<string, unknown> {
    if (msg.role === 'user' && msg.imageBase64 && this.supportsVision) {
      const mime = msg.imageMimeType ?? 'image/jpeg';
      return {
        role: 'user',
        content: [
          { type: 'text', text: msg.text },
          {
            type: 'image_url',
            image_url: {
              url: `data:${mime};base64,${msg.imageBase64}`,
              detail: 'high',
            },
          },
        ],
      };
    }
    return {
      role: msg.role,
      content: msg.text,
    };
  }

  private usesMaxCompletionTokens(): boolean {
    if (this.id !== 'openai') return false;
    const m = this.model.toLowerCase();
    return /^(?:gpt-5|gpt-6|o1|o3|o4)/.test(m);
  }

  async *streamCompletion(options: StreamOptions): AsyncGenerator<string, void, unknown> {
    const endpoint = `${this.baseUrl}/chat/completions`;
    const limit = options.maxTokens ?? 700;
    const body: Record<string, unknown> = {
      model: this.model,
      messages: options.messages.map((m) => this.formatMessage(m)),
      stream: true,
      temperature: options.temperature ?? 0.1,
    };

    if (this.usesMaxCompletionTokens()) {
      body.max_completion_tokens = limit;
    } else {
      body.max_tokens = limit;
    }

    const res = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers: this.buildHeaders(),
      body: JSON.stringify(body),
      signal: options.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `[${this.id}] HTTP ${res.status}: ${errText.slice(0, 300) || res.statusText}`,
      );
    }

    if (!res.body) {
      throw new Error(`[${this.id}] Empty response body from streaming endpoint`);
    }

    for await (const data of parseSSEStream(res.body, options.signal)) {
      try {
        const parsed = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
        };
        const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content;
        if (delta) {
          yield delta;
        }
      } catch {
        // Skip keep-alive comments or malformed chunks
      }
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/models`, {
        headers: this.buildHeaders(),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const ids = (data.data ?? [])
        .map((m) => m.id || '')
        .filter(
          (id) =>
            Boolean(id) &&
            !id.includes('embedding') &&
            !id.includes('whisper') &&
            !id.includes('tts') &&
            !id.includes('moderation') &&
            !id.includes('dall-e'),
        )
        .sort();
      return Array.from(new Set(ids)).slice(0, 120);
    } catch {
      return [];
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      let output = '';
      for await (const chunk of this.streamCompletion({
        messages: [{ role: 'user', text: 'Reply with OK only.' }],
        maxTokens: 16,
        temperature: 0,
      })) {
        output += chunk;
        if (output.length >= 2) break;
      }
      const models = await this.listModels();
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Conectado a ${this.id} (${this.model})`,
        availableModels: models.length > 0 ? models : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
