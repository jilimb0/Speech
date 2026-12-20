import { validateSafeAudioUrl } from '../routes/b2b-transcribe.js';

export interface SpeechMcpOptions {
  transcribeUrl: (
    audioUrl: string,
    language?: string,
  ) => Promise<{ text: string; cached?: boolean }>;
}

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: Record<string, unknown>;
}

function encodeResult(id: unknown, result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function encodeError(id: unknown, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
}

export function createSpeechMcpHandler(options: SpeechMcpOptions) {
  return async function handleLine(rawLine: string): Promise<string | null> {
    const trimmed = rawLine.trim();
    if (!trimmed) return null;

    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      return encodeError(null, -32700, 'Parse error');
    }

    if (typeof req.method !== 'string') {
      return encodeError(req.id, -32600, 'Invalid Request');
    }

    if (req.method === 'notifications/initialized' || req.id === undefined) {
      return null;
    }

    switch (req.method) {
      case 'initialize':
        return encodeResult(req.id, {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'speech-mcp', version: '1.0.0' },
        });

      case 'tools/list':
        return encodeResult(req.id, {
          tools: [
            {
              name: 'speech_validate_url',
              description:
                'Validate whether an audio URL passes Speech SSRF safety rules (HTTPS public URL).',
              inputSchema: {
                type: 'object',
                properties: {
                  audioUrl: { type: 'string', description: 'Public HTTPS URL to an audio file' },
                },
                required: ['audioUrl'],
              },
            },
            {
              name: 'speech_transcribe_url',
              description:
                'Transcribe a public HTTPS audio file via Speech FasterWhisper pipeline.',
              inputSchema: {
                type: 'object',
                properties: {
                  audioUrl: { type: 'string', description: 'Public HTTPS URL to an audio file' },
                  language: {
                    type: 'string',
                    description: 'Optional BCP-47 language code (e.g. ru, en)',
                  },
                },
                required: ['audioUrl'],
              },
            },
          ],
        });

      case 'tools/call': {
        const params = req.params ?? {};
        const toolName = typeof params.name === 'string' ? params.name : '';
        const args = (
          params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
        ) as Record<string, unknown>;
        const audioUrl = typeof args.audioUrl === 'string' ? args.audioUrl.trim() : '';

        if (toolName === 'speech_validate_url') {
          const safe = audioUrl ? validateSafeAudioUrl(audioUrl) : null;
          return encodeResult(req.id, {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  valid: safe !== null,
                  normalizedUrl: safe?.toString() ?? null,
                }),
              },
            ],
            isError: false,
          });
        }

        if (toolName === 'speech_transcribe_url') {
          const safe = audioUrl ? validateSafeAudioUrl(audioUrl) : null;
          if (!safe) {
            return encodeResult(req.id, {
              content: [
                { type: 'text', text: 'Invalid or unsafe audioUrl: HTTPS public URL required' },
              ],
              isError: true,
            });
          }
          const language = typeof args.language === 'string' ? args.language : undefined;
          const res = await options.transcribeUrl(safe.toString(), language);
          return encodeResult(req.id, {
            content: [{ type: 'text', text: JSON.stringify(res) }],
            isError: false,
          });
        }

        return encodeError(req.id, -32602, `Unknown tool: ${toolName}`);
      }

      default:
        return encodeError(req.id, -32601, `Method not found: ${req.method}`);
    }
  };
}
