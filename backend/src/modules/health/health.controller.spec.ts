import { Test, TestingModule } from '@nestjs/testing';
import { HealthCheckService, TerminusModule } from '@nestjs/terminus';
import { ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;
  let healthService: HealthService;

  const mockHealthService = {
    check: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthService, useValue: mockHealthService },
        { provide: HealthCheckService, useValue: {} },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    healthService = module.get<HealthService>(HealthService);
  });

  afterEach(() => jest.clearAllMocks());

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('check', () => {
    it('should return health check result', async () => {
      const expected = {
        status: 'ok',
        details: {
          liveness: { status: 'up' },
          database: { status: 'up' },
          disk: { status: 'up' },
        },
      };
      mockHealthService.check.mockResolvedValue(expected);

      const result = await controller.check();

      expect(result).toEqual(expected);
      expect(healthService.check).toHaveBeenCalled();
    });

    it('should propagate errors', async () => {
      mockHealthService.check.mockRejectedValue(
        new Error('Health check failed'),
      );

      await expect(controller.check()).rejects.toThrow('Health check failed');
    });
  });
});

describe('HealthService', () => {
  const setup = async (query: () => Promise<unknown>) => {
    const module = await Test.createTestingModule({
      imports: [TerminusModule],
      providers: [
        HealthService,
        {
          provide: DataSource,
          useValue: { options: { type: 'postgres' }, query },
        },
      ],
    }).compile();
    module.useLogger(false);
    return module.resolve(HealthService);
  };

  it('is healthy when the database answers', async () => {
    const service = await setup(async () => [{ 1: 1 }]);
    await expect(service.check()).resolves.toMatchObject({ status: 'ok' });
  });

  it('is not healthy when the database is down', async () => {
    const service = await setup(async () => {
      throw new Error('ECONNREFUSED');
    });
    await expect(service.check()).rejects.toThrow(ServiceUnavailableException);
  });
});
