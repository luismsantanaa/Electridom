import { Test, TestingModule } from '@nestjs/testing';
import { LlmService } from '../llm.service';
import { LlmGateway } from '../llm.gateway';
import { CalcRequestDto } from '../dto/calc-request.dto';
import { ExplainRequestDto } from '../dto/explain-request.dto';
import { StreamResponse } from '../interfaces/provider.interface';

describe('LlmService', () => {
  let service: LlmService;
  let gateway: LlmGateway;

  const mockGateway = {
    generate: jest.fn(),
    generateStream: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LlmService,
        {
          provide: LlmGateway,
          useValue: mockGateway,
        },
      ],
    }).compile();

    service = module.get<LlmService>(LlmService);
    gateway = module.get<LlmGateway>(LlmGateway);

    // Reset mocks
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('calculate', () => {
    const mockCalcRequest: CalcRequestDto = {
      system: {
        voltage: 120,
        phases: 1,
        frequency: 60,
      },
      superficies: [
        { nombre: 'Sala', area_m2: 20, tipo: 'sala' },
        { nombre: 'Cocina', area_m2: 12, tipo: 'cocina' },
      ],
      consumos: [
        { nombre: 'Televisor', potencia_w: 100, tipo: 'electrodomestico', ambiente: 'Sala' },
        { nombre: 'Refrigerador', potencia_w: 300, tipo: 'electrodomestico', ambiente: 'Cocina' },
      ],
    };

    it('should return calculation result with metadata', async () => {
      const mockResponse = {
        content: JSON.stringify({
          demanda_total: 400,
          corriente_total: 3.33,
          calibre_recomendado: '12 AWG',
        }),
        provider: 'openai',
        model: 'gpt-4',
        usage: { totalTokens: 500 },
      };

      mockGateway.generate.mockResolvedValue(mockResponse);

      const result = await service.calculate(mockCalcRequest);

      expect(result).toHaveProperty('demanda_total');
      expect(result).toHaveProperty('metadata');
      expect(result.metadata).toHaveProperty('correlationId');
      expect(result.metadata).toHaveProperty('provider', 'openai');
      expect(result.metadata).toHaveProperty('model', 'gpt-4');
      expect(result.metadata).toHaveProperty('duration');
      expect(result.metadata).toHaveProperty('tokensUsed', 500);
    });

    it('should handle non-JSON response gracefully', async () => {
      const mockResponse = {
        content: 'La demanda total es 400W con un calibre de 12 AWG.',
        provider: 'openai',
        model: 'gpt-4',
        usage: { totalTokens: 300 },
      };

      mockGateway.generate.mockResolvedValue(mockResponse);

      const result = await service.calculate(mockCalcRequest);

      expect(result).toHaveProperty('summary');
      expect(result).toHaveProperty('error', 'Respuesta no estructurada');
      expect(result).toHaveProperty('raw_response');
      expect(result).toHaveProperty('metadata');
    });

    it('should propagate gateway errors', async () => {
      const error = new Error('Gateway timeout');
      mockGateway.generate.mockRejectedValue(error);

      await expect(service.calculate(mockCalcRequest)).rejects.toThrow('Gateway timeout');
    });

    it('should use default temperature when not specified', async () => {
      const mockResponse = {
        content: '{"result": "ok"}',
        provider: 'openai',
        model: 'gpt-4',
        usage: { totalTokens: 100 },
      };

      mockGateway.generate.mockResolvedValue(mockResponse);

      await service.calculate(mockCalcRequest);

      expect(mockGateway.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          temperature: 0.3,
        }),
      );
    });

    it('should use custom temperature when specified', async () => {
      const mockResponse = {
        content: '{"result": "ok"}',
        provider: 'openai',
        model: 'gpt-4',
        usage: { totalTokens: 100 },
      };

      mockGateway.generate.mockResolvedValue(mockResponse);

      const requestWithTemp = { ...mockCalcRequest, temperature: 0.5 };
      await service.calculate(requestWithTemp);

      expect(mockGateway.generate).toHaveBeenCalledWith(
        expect.objectContaining({
          temperature: 0.5,
        }),
      );
    });
  });

  describe('explain', () => {
    const mockExplainRequest: ExplainRequestDto = {
      question: '¿Cómo calcular la demanda eléctrica?',
    };

    it('should yield stream responses', async () => {
      const mockChunks = [
        { content: 'Para calcular ', done: false, model: 'gpt-4', provider: 'openai' },
        { content: 'la demanda eléctrica...', done: false, model: 'gpt-4', provider: 'openai' },
        { content: '', done: true, model: 'gpt-4', provider: 'openai' },
      ];

      mockGateway.generateStream.mockImplementation(async function* () {
        for (const chunk of mockChunks) {
          yield chunk;
        }
      });

      const chunks: StreamResponse[] = [];
      for await (const chunk of service.explain(mockExplainRequest)) {
        chunks.push(chunk);
      }

      expect(chunks).toHaveLength(3);
      expect(chunks[0]).toHaveProperty('correlationId');
      expect(chunks[0].content).toBe('Para calcular ');
      expect(chunks[2].done).toBe(true);
    });

    it('should handle errors in stream', async () => {
      // eslint-disable-next-line require-yield
      mockGateway.generateStream.mockImplementation(async function* () {
        throw new Error('Stream failed');
      });

      const chunks: StreamResponse[] = [];
      for await (const chunk of service.explain(mockExplainRequest)) {
        chunks.push(chunk);
      }

      expect(chunks).toHaveLength(1);
      expect(chunks[0].content).toContain('Error');
      expect(chunks[0].done).toBe(true);
    });

    it('should include context in prompt when provided', async () => {
      const mockResponse: StreamResponse = {
        content: 'Explanation...',
        done: true,
        model: 'gpt-4',
        provider: 'openai',
      };

      mockGateway.generateStream.mockImplementation(async function* () {
        yield mockResponse;
      });

      const requestWithContext: ExplainRequestDto = {
        question: '¿Qué es un circuito eléctrico?',
        context: 'Instalación residencial 120V',
      };

      const chunks: StreamResponse[] = [];
      for await (const chunk of service.explain(requestWithContext)) {
        chunks.push(chunk);
      }

      expect(chunks).toHaveLength(1);
    });
  });
});