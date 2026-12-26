import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '../src/core/config/ConfigStore';
import { AnthropicProvider } from '../src/core/providers/AnthropicProvider';
import { GeminiProvider } from '../src/core/providers/GeminiProvider';
import { OpenAICompatibleProvider } from '../src/core/providers/OpenAICompatibleProvider';
import { ProviderRouter } from '../src/core/providers/ProviderRegistry';

function makeSSEResponse(events: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(evt));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Multi-Provider Streaming Adapters & Failover', () => {
  it('streams OpenAI-compatible SSE chunks', async () => {
    const fakeFetch: typeof fetch = async () =>
      makeSSEResponse([
        'data: {"choices":[{"delta":{"content":"CLICK #1\\n"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"DONE \\"Ok\\""}}]}\n\n',
        'data: [DONE]\n\n',
      ]);

    const cfg = createDefaultConfig();
    const provider = new OpenAICompatibleProvider(
      { ...cfg.providers.openai, apiKey: 'sk-test' },
      fakeFetch,
    );

    const chunks: string[] = [];
    for await (const c of provider.streamCompletion({
      messages: [{ role: 'user', text: 'test' }],
    })) {
      chunks.push(c);
    }
    expect(chunks.join('')).toBe('CLICK #1\nDONE "Ok"');
  });

  it('streams native Anthropic Messages SSE chunks', async () => {
    const fakeFetch: typeof fetch = async () =>
      makeSSEResponse([
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"SAY \\"Hola\\"\\n"}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"DONE \\"Listo\\""}}\n\n',
      ]);

    const cfg = createDefaultConfig();
    const provider = new AnthropicProvider(
      { ...cfg.providers.anthropic, apiKey: 'sk-ant-test' },
      fakeFetch,
    );

    let out = '';
    for await (const c of provider.streamCompletion({
      messages: [
        { role: 'system', text: 'sys' },
        { role: 'user', text: 'go' },
      ],
    })) {
      out += c;
    }
    expect(out).toBe('SAY "Hola"\nDONE "Listo"');
  });

  it('streams native Google Gemini SSE chunks', async () => {
    const fakeFetch: typeof fetch = async () =>
      makeSSEResponse([
        'data: {"candidates":[{"content":{"parts":[{"text":"LAUNCH \\"notepad\\"\\n"}]}}]}\n\n',
        'data: {"candidates":[{"content":{"parts":[{"text":"DONE \\"Abierto\\""}]}}]}\n\n',
      ]);

    const cfg = createDefaultConfig();
    const provider = new GeminiProvider(
      { ...cfg.providers.gemini, apiKey: 'AIza-test' },
      fakeFetch,
    );

    let out = '';
    for await (const c of provider.streamCompletion({
      messages: [{ role: 'user', text: 'open notepad' }],
    })) {
      out += c;
    }
    expect(out).toBe('LAUNCH "notepad"\nDONE "Abierto"');
  });

  it('fails over automatically to secondary provider on HTTP 429', async () => {
    let calls = 0;
    const fakeFetch: typeof fetch = async (input) => {
      calls++;
      const url = String(input);
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response('rate limit exceeded', { status: 429 });
      }
      return makeSSEResponse([
        'data: {"choices":[{"delta":{"content":"DONE \\"Recovered via OpenAI\\""}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    };

    const cfg = createDefaultConfig();
    cfg.activeProvider = 'gemini';
    cfg.enableFailover = true;
    cfg.providers.gemini.apiKey = 'gemini-key';
    cfg.providers.openai.apiKey = 'openai-key';

    const router = new ProviderRouter(fakeFetch);
    let selectedProvider = '';
    let failedFrom = '';
    let out = '';

    for await (const c of router.streamWithFailover(
      cfg,
      { messages: [{ role: 'user', text: 'hello' }] },
      (meta) => {
        selectedProvider = meta.providerId;
        failedFrom = meta.failedOverFrom ?? '';
      },
    )) {
      out += c;
    }

    expect(calls).toBe(2);
    expect(selectedProvider).toBe('openai');
    expect(failedFrom).toBe('gemini');
    expect(out).toContain('Recovered via OpenAI');
  });
});
