import type { ProviderId, ProviderProfile } from '../../shared/types';
import {
  parseSSEStream,
  type AIProvider,
  type ChatMessage,
  type ConnectionTestResult,
  type StreamOptions,
} from './types';

/**
 * Native Anthropic Messages API streaming adapter (Claude Sonnet / Haiku / Opus).
 * Enables ephemeral prompt caching on the system prompt to minimize multi-step latency.
 */
export class AnthropicProvider implements AIProvider {
  public readonly id: ProviderId = 'anthropic';
  public readonly model: string;
  public readonly supportsVision: boolean;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(profile: ProviderProfile, fetchImpl: typeof fetch = fetch) {
    this.model = profile.model;
    this.supportsVision = profile.supportsVision;
    this.apiKey = profile.apiKey.trim();
    this.baseUrl = (profile.baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  private splitMessages(messages: ChatMessage[]) {
    const systemParts: string[] = [];
    const conversation: Array<Record<string, unknown>> = [];

    for (const msg of messages) {
      if (msg.role === 'system') {
        systemParts.push(msg.text);
        continue;
      }

      if (msg.role === 'user' && msg.imageBase64 && this.supportsVision) {
        conversation.push({
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: msg.imageMimeType ?? 'image/jpeg',
                data: msg.imageBase64,
              },
            },
            { type: 'text', text: msg.text },
          ],
        });
      } else {
        conversation.push({
          role: msg.role,
          content: msg.text,
        });
      }
    }

    return { systemText: systemParts.join('\n\n'), conversation };
  }

  async *streamCompletion(options: StreamOptions): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('[anthropic] Missing API key');
    }

    const { systemText, conversation } = this.splitMessages(options.messages);
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: options.maxTokens ?? 700,
      temperature: options.temperature ?? 0.1,
      stream: true,
      messages: conversation,
    };

    if (systemText) {
      body.system = [
        {
          type: 'text',
          text: systemText,
          cache_control: { type: 'ephemeral' },
        },
      ];
    }

    const res = await this.fetchImpl(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: options.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`[anthropic] HTTP ${res.status}: ${errText.slice(0, 300) || res.statusText}`);
    }

    if (!res.body) {
      throw new Error('[anthropic] Empty response body');
    }

    for await (const data of parseSSEStream(res.body, options.signal)) {
      try {
        const evt = JSON.parse(data) as {
          type?: string;
          delta?: { type?: string; text?: string };
        };
        if (evt.type === 'content_block_delta' && evt.delta?.type === 'text_delta' && evt.delta.text) {
          yield evt.delta.text;
        }
      } catch {
        // Ignore ping/metadata events
      }
    }
  }

  async listModels(): Promise<string[]> {
    if (!this.apiKey) return [];
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/models`, {
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      return (data.data ?? []).map((m) => m.id || '').filter(Boolean);
    } catch {
      return [];
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const started = Date.now();
    try {
      let out = '';
      for await (const chunk of this.streamCompletion({
        messages: [{ role: 'user', text: 'Reply with OK only.' }],
        maxTokens: 16,
        temperature: 0,
      })) {
        out += chunk;
        if (out.length >= 2) break;
      }
      const models = await this.listModels();
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Conectado a Anthropic (${this.model})`,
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
