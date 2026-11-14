import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RulesService } from '../rules.service';
import { NormRule } from '../entities/norm-rule.entity';

describe('RulesService', () => {
  let service: RulesService;
  let repository: Repository<NormRule>;

  const mockRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RulesService,
        {
          provide: getRepositoryToken(NormRule),
          useValue: mockRepository,
        },
      ],
    }).compile();

    service = module.get<RulesService>(RulesService);
    repository = module.get<Repository<NormRule>>(getRepositoryToken(NormRule));

    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAll', () => {
    it('should return all rules', async () => {
      const mockRules: Partial<NormRule>[] = [
        { id: '1', code: 'DEM-001', description: 'Factor de demanda' },
        { id: '2', code: 'AMP-001', description: 'Ampacidad de conductores' },
      ];

      mockRepository.find.mockResolvedValue(mockRules);

      const result = await service.findAll();

      expect(result).toEqual(mockRules);
      expect(mockRepository.find).toHaveBeenCalled();
    });

    it('should return empty array when no rules exist', async () => {
      mockRepository.find.mockResolvedValue([]);

      const result = await service.findAll();

      expect(result).toEqual([]);
    });
  });

  describe('findByCode', () => {
    it('should find legacy rule when no active rule set exists', async () => {
      const mockRule: Partial<NormRule> = {
        id: '1',
        code: 'DEM-001',
        description: 'Factor de demanda',
      };

      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(mockRule),
      };

      mockRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.findByCode('DEM-001');

      expect(result).toEqual(mockRule);
      expect(mockQueryBuilder.where).toHaveBeenCalledWith('rule.code = :code', { code: 'DEM-001' });
    });

    it('should find active rule when legacy rule not found', async () => {
      const mockRule: Partial<NormRule> = {
        id: '2',
        code: 'DEM-001',
        description: 'Factor de demanda activo',
      };

      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn()
          .mockResolvedValueOnce(null)  // Legacy rule not found
          .mockResolvedValueOnce(mockRule),  // Active rule found
      };

      mockRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.findByCode('DEM-001');

      expect(result).toEqual(mockRule);
    });

    it('should return null when rule not found', async () => {
      const mockQueryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      };

      mockRepository.createQueryBuilder.mockReturnValue(mockQueryBuilder);

      const result = await service.findByCode('NONEXISTENT');

      expect(result).toBeNull();
    });
  });

  describe('create', () => {
    it('should create and save a new rule', async () => {
      const ruleData: Partial<NormRule> = {
        code: 'NEW-001',
        description: 'Nueva regla',
        numericValue: '100',
        unit: 'W',
        category: 'demanda',
      };

      const mockCreatedRule = { id: '3', ...ruleData };
      mockRepository.create.mockReturnValue(mockCreatedRule);
      mockRepository.save.mockResolvedValue(mockCreatedRule);

      const result = await service.create(ruleData);

      expect(result).toEqual(mockCreatedRule);
      expect(mockRepository.create).toHaveBeenCalledWith(ruleData);
      expect(mockRepository.save).toHaveBeenCalledWith(mockCreatedRule);
    });
  });

  describe('update', () => {
    it('should update and return the rule', async () => {
      const updateData: Partial<NormRule> = {
        description: 'Regla actualizada',
        numericValue: '200',
      };

      const mockUpdatedRule = { id: '1', code: 'DEM-001', ...updateData };
      mockRepository.update.mockResolvedValue({ affected: 1 });
      mockRepository.findOne.mockResolvedValue(mockUpdatedRule);

      const result = await service.update('1', updateData);

      expect(result).toEqual(mockUpdatedRule);
      expect(mockRepository.update).toHaveBeenCalledWith('1', updateData);
      expect(mockRepository.findOne).toHaveBeenCalledWith({ where: { id: '1' } });
    });

    it('should return null when rule not found', async () => {
      mockRepository.update.mockResolvedValue({ affected: 0 });
      mockRepository.findOne.mockResolvedValue(null);

      const result = await service.update('nonexistent', { description: 'test' });

      expect(result).toBeNull();
    });
  });

  describe('delete', () => {
    it('should delete the rule', async () => {
      mockRepository.delete.mockResolvedValue({ affected: 1 });

      await service.delete('1');

      expect(mockRepository.delete).toHaveBeenCalledWith('1');
    });
  });

  describe('count', () => {
    it('should return the count of rules', async () => {
      mockRepository.count.mockResolvedValue(42);

      const result = await service.count();

      expect(result).toBe(42);
      expect(mockRepository.count).toHaveBeenCalled();
    });
  });
});