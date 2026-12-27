import { ConfigService } from '@nestjs/config';
import { LlmGateway } from './llm.gateway';
import { OllamaProvider } from './providers/ollama.provider';
import { OpenAiProvider } from './providers/openai.provider';

const prompt = { systemPrompt: 'Eres electricista', userPrompt: 'Hola' };
type Route = (
  body: Record<string, unknown>,
  init: RequestInit,
) => [number, unknown];

/** The gateway with its real providers; only the network is replaced. */
function setup(
  settings: Record<string, string>,
  routes: Record<string, Route>,
) {
  const calls: string[] = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init = {}) => {
    calls.push(String(url));
    const route = Object.entries(routes).find(([path]) =>
      String(url).endsWith(path),
    );
    if (!route) throw new Error('connect ECONNREFUSED');
    const [status, body] = route[1](
      JSON.parse((init.body as string) ?? '{}'),
      init,
    );
    return new Response(JSON.stringify(body), { status });
  });
  const config = {
    get: (name: string, fallback?: string) => settings[name] ?? fallback,
  } as unknown as ConfigService;
  const gateway = new LlmGateway(
    config,
    new OllamaProvider(config),
    new OpenAiProvider(config),
  );
  return { gateway, calls };
}

const openai: Route = (body, init) => [
  200,
  {
    choices: [
      {
        message: {
          content: `${body.model as string}|${(init.headers as Record<string, string>).Authorization}`,
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  },
];

describe('LlmGateway', () => {
  afterEach(() => jest.restoreAllMocks());

  it('asks OpenAI with the key and the model of the settings', async () => {
    const { gateway } = setup(
      { LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'k', OPENAI_MODEL: 'm' },
      { '/chat/completions': openai },
    );
    const answer = await gateway.generate(prompt);
    expect(answer).toMatchObject({
      content: 'm|Bearer k',
      provider: 'openai',
      usage: { totalTokens: 15 },
    });
    expect(await gateway.status()).toEqual({ available: true, external: true });
  });

  it('asks the local model, and says the data stays here', async () => {
    const { gateway, calls } = setup(
      { OLLAMA_URL: 'http://local' },
      {
        '/api/tags': () => [200, {}],
        '/api/generate': (body) => [
          200,
          { response: body.prompt, prompt_eval_count: 3, eval_count: 4 },
        ],
      },
    );
    const answer = await gateway.generate(prompt);
    expect(answer.content).toBe('Eres electricista\n\nHola');
    expect(answer.usage?.totalTokens).toBe(7);
    expect(await gateway.status()).toEqual({
      available: true,
      external: false,
    });
    expect(calls.every((url) => url.startsWith('http://local'))).toBe(true);
  });

  it('turns to OpenAI when the local model fails', async () => {
    const { gateway } = setup(
      { OPENAI_API_KEY: 'k' },
      {
        '/api/tags': () => [200, {}],
        '/api/generate': () => [500, {}],
        '/chat/completions': openai,
      },
    );
    expect((await gateway.generate(prompt)).provider).toBe('openai');
  });

  it('passes on the failure when there is nobody else to ask', async () => {
    const { gateway } = setup(
      { LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'k' },
      { '/chat/completions': () => [429, {}] },
    );
    await expect(gateway.generate(prompt)).rejects.toThrow(
      'OpenAI API error: 429',
    );
  });

  it('works without AI', async () => {
    const { gateway } = setup({}, {});
    expect(await gateway.status()).toEqual({
      available: false,
      external: false,
    });
    await expect(gateway.generate(prompt)).rejects.toThrow(
      'No LLM providers available',
    );
  });
});
