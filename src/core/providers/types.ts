import type { ProviderId } from '../../shared/types';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  text: string;
  imageBase64?: string;
  imageMimeType?: 'image/jpeg' | 'image/png';
}

export interface StreamOptions {
  messages: ChatMessage[];
  signal?: AbortSignal;
  maxTokens?: number;
  temperature?: number;
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  availableModels?: string[];
}

export interface AIProvider {
  readonly id: ProviderId;
  readonly model: string;
  readonly supportsVision: boolean;
  streamCompletion(options: StreamOptions): AsyncGenerator<string, void, unknown>;
  listModels(): Promise<string[]>;
  testConnection(): Promise<ConnectionTestResult>;
}

/**
 * Shared SSE line splitter that works with any Fetch ReadableStream<Uint8Array>.
 */
export async function* parseSSEStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<string, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const rawLine = buffer.slice(0, newlineIdx).replace(/\r$/, '');
        buffer = buffer.slice(newlineIdx + 1);
        newlineIdx = buffer.indexOf('\n');

        if (rawLine.startsWith('data:')) {
          const data = rawLine.slice(5).trim();
          if (data && data !== '[DONE]') {
            yield data;
          }
        }
      }
    }

    const trailing = buffer.trim();
    if (trailing.startsWith('data:')) {
      const data = trailing.slice(5).trim();
      if (data && data !== '[DONE]') {
        yield data;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    reader.releaseLock();
  }
}
