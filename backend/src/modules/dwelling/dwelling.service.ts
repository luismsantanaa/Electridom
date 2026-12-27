import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RulesAdminService } from '../rules-admin/services/rules-admin.service';
import { CatalogItemDto, ChangeRulesDto } from './dtos/dwelling-input.dto';
import { calculateDwelling, InvalidDwellingError } from './engine/engine';
import { EDITION, RuleCode, RULES, RuleValues } from './engine/nec-2023';
import type { DwellingInput, DwellingResult } from './engine/types';
import { EquipmentItem } from './entities/equipment-item.entity';
import { EQUIPMENT_CATALOG } from './equipment-catalog';

@Injectable()
export class DwellingService {
  constructor(
    private readonly rulesAdminService: RulesAdminService,
    @InjectRepository(EquipmentItem)
    private readonly equipmentRepository: Repository<EquipmentItem>,
  ) {}

  /** The only calculation of the application: every screen and file comes from it. */
  async calculate(input: DwellingInput): Promise<DwellingResult> {
    const overrides = await this.ruleOverrides();
    try {
      return calculateDwelling(input, overrides);
    } catch (error) {
      if (error instanceof InvalidDwellingError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  /** Every rule of the engine, with the value an active rule set gives it. */
  async rules() {
    const overrides = await this.ruleOverrides();
    return {
      edition: EDITION,
      rules: Object.entries(RULES).map(([code, rule]) => ({
        code,
        ...rule,
        value: overrides[code as RuleCode] ?? rule.value,
        defaultValue: rule.value,
      })),
    };
  }

  /** Only what differs from the code is stored; saved versions keep their own values. */
  async changeRules(actor: string, { reason, rules }: ChangeRulesDto) {
    const changed = rules.filter(({ code, value }) => RULES[code].value !== value);
    await this.rulesAdminService.replaceActive(
      reason,
      actor,
      changed.map(({ code, value }) => ({
        code,
        description: RULES[code].description,
        numericValue: value,
        unit: RULES[code].unit,
        category: RULES[code].article,
        source: EDITION,
        isDefault: false,
      })),
    );
    return this.rules();
  }

  async catalog(ownerId: string) {
    const own = await this.equipmentRepository.find({
      where: { ownerId },
      order: { name: 'ASC' },
    });
    return [
      ...own.map((e) => ({
        id: e.id,
        name: e.name,
        kind: e.kind,
        watts: e.watts,
        connection: e.connection,
        averageWatts: e.averageWatts ?? undefined,
        hoursPerDay: e.hoursPerDay ?? undefined,
      })),
      ...EQUIPMENT_CATALOG.filter((e) => !own.some((o) => o.name === e.name)),
    ];
  }

  /** Adds it, or replaces the one of the same name. */
  async saveToCatalog(ownerId: string, item: CatalogItemDto) {
    await this.equipmentRepository.upsert(
      {
        ...item,
        averageWatts: item.averageWatts ?? null,
        hoursPerDay: item.hoursPerDay ?? null,
        ownerId,
      },
      ['ownerId', 'name'],
    );
    return this.catalog(ownerId);
  }

  async removeFromCatalog(ownerId: string, id: string): Promise<void> {
    const { affected } = await this.equipmentRepository.delete({ id, ownerId });
    if (!affected) throw new NotFoundException('El equipo no existe');
  }

  private async ruleOverrides(): Promise<Partial<RuleValues>> {
    const active = await this.rulesAdminService
      .getActiveRuleSet()
      .catch((error: unknown) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      });
    return Object.fromEntries(
      (active?.rules ?? [])
        .filter((rule) => rule.code in RULES)
        .map((rule) => [rule.code, rule.numericValue]),
    );
  }
}
