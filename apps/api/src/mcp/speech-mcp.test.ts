import { describe, expect, it, vi } from 'vitest';
import { createSpeechMcpHandler } from './speech-mcp.js';

describe('speech-mcp stdio JSON-RPC handler', () => {
  it('handles initialize, tools/list, and SSRF-safe tools/call', async () => {
    const transcribeUrl = vi.fn().mockResolvedValue({ text: 'Привет мир', cached: false });
    const handleLine = createSpeechMcpHandler({ transcribeUrl });

    const init = JSON.parse(
      (await handleLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }))) ?? '{}',
    );
    expect(init.result.serverInfo.name).toBe('speech-mcp');

    expect(
      await handleLine(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })),
    ).toBeNull();

    const list = JSON.parse(
      (await handleLine(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))) ?? '{}',
    );
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'speech_validate_url',
      'speech_transcribe_url',
    ]);

    const unsafe = JSON.parse(
      (await handleLine(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'speech_transcribe_url',
            arguments: { audioUrl: 'http://127.0.0.1/a.ogg' },
          },
        }),
      )) ?? '{}',
    );
    expect(unsafe.result.isError).toBe(true);
    expect(transcribeUrl).not.toHaveBeenCalled();

    const ok = JSON.parse(
      (await handleLine(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'speech_transcribe_url',
            arguments: { audioUrl: 'https://cdn.example.com/voice.ogg', language: 'ru' },
          },
        }),
      )) ?? '{}',
    );
    expect(ok.result.isError).toBe(false);
    expect(transcribeUrl).toHaveBeenCalledWith('https://cdn.example.com/voice.ogg', 'ru');
  });
});
