import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Workbook } from 'exceljs';
import { Repository } from 'typeorm';
import { RulesAdminService } from '../rules-admin/services/rules-admin.service';
import { DwellingService } from './dwelling.service';
import { DwellingInputDto } from './dtos/dwelling-input.dto';
import { RULES } from './engine/nec-2023';
import { EquipmentItem } from './entities/equipment-item.entity';
import { MaterialPrice } from './entities/material-price.entity';
import { MaterialsService } from './materials/materials.service';
import { ReportService } from './report/report.service';
import { oneLineDiagram } from './report/one-line-diagram';

const house = {
  dwelling: 'house',
  service: '120/240',
  rooms: [
    { name: 'Sala', areaM2: 30 },
    { name: 'Cocina', areaM2: 14 },
  ],
  equipment: [
    { name: 'Nevera', room: 'Cocina', kind: 'receptacle', watts: 600 },
    {
      name: 'Bomba',
      room: 'Cocina',
      kind: 'motor',
      watts: 750,
      connection: '240',
    },
  ],
};

const pipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
});
const parse = (body: unknown): Promise<DwellingInputDto> =>
  pipe.transform(body, { type: 'body', metatype: DwellingInputDto });

function setup(
  active: { code: string; numericValue: number }[] = [],
  own: Partial<EquipmentItem>[] = [],
) {
  const rules = {
    getActiveRuleSet: jest.fn(() =>
      active.length
        ? Promise.resolve({ rules: active })
        : Promise.reject(new NotFoundException()),
    ),
    replaceActive: jest.fn().mockResolvedValue(undefined),
  };
  const equipment = {
    find: jest.fn().mockResolvedValue(own),
    upsert: jest.fn(),
    delete: jest.fn().mockResolvedValue({ affected: 0 }),
  };
  const service = new DwellingService(
    rules as unknown as RulesAdminService,
    equipment as unknown as Repository<EquipmentItem>,
  );
  return { service, rules, equipment };
}

describe('dwelling', () => {
  it('calculates what a client sends', async () => {
    const result = await setup().service.calculate(await parse(house));
    expect(result.circuits.length).toBeGreaterThan(0);
  });

  it('applies the active rules of the administrator', async () => {
    const code = Object.keys(RULES)[0];
    const { service } = setup([{ code, numericValue: 12345 }]);
    const rule = (await service.rules()).rules.find((r) => r.code === code)!;
    expect(rule.value).toBe(12345);
    expect(rule.defaultValue).not.toBe(12345);
  });

  it('stores only the rules that differ from the code', async () => {
    const { service, rules } = setup();
    const [same, changed] = Object.keys(RULES) as (keyof typeof RULES)[];
    await service.changeRules('ana', {
      reason: 'Prueba',
      rules: [
        { code: same, value: RULES[same].value },
        { code: changed, value: RULES[changed].value + 1 },
      ],
    });
    const stored = rules.replaceActive.mock.calls[0][2];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      code: changed,
      numericValue: RULES[changed].value + 1,
    });
  });

  it('puts the equipment of the user before the one of the catalogue with the same name', async () => {
    const [first] = await setup().service.catalog('u');
    const list = await setup(
      [],
      [{ id: '1', name: first.name, watts: 1 }],
    ).service.catalog('u');
    expect(list.filter((e) => e.name === first.name)).toMatchObject([
      { id: '1', watts: 1 },
    ]);
  });

  it('does not remove the equipment of somebody else', async () => {
    await expect(setup().service.removeFromCatalog('u', '1')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('explains an input that cannot be calculated', async () => {
    const input = await parse({
      ...house,
      equipment: [{ ...house.equipment[0], room: 'Azotea' }],
    });
    await expect(setup().service.calculate(input)).rejects.toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['no rooms', { ...house, rooms: [] }],
    ['a negative area', { ...house, rooms: [{ name: 'Sala', areaM2: -1 }] }],
    ['a service that does not exist', { ...house, service: '999' }],
    ['a field nobody knows', { ...house, formula: 'x' }],
    [
      'power as text',
      { ...house, equipment: [{ ...house.equipment[0], watts: 'mucho' }] },
    ],
  ])('refuses %s', async (_, body) => {
    await expect(parse(body)).rejects.toThrow(BadRequestException);
  });

  it('draws every circuit, and escapes the names that people type', async () => {
    const result = await setup().service.calculate(
      await parse({
        ...house,
        rooms: [house.rooms[0], { name: 'Cocina <b>&', areaM2: 14 }],
        equipment: [
          {
            ...house.equipment[1],
            name: 'Bomba <script>',
            room: 'Cocina <b>&',
          },
        ],
      }),
    );
    const svg = oneLineDiagram('Casa <i>', '120/240', result);
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('<i>');
    for (const circuit of result.circuits)
      expect(svg).toContain(String(circuit.id));
  });

  it('writes a workbook with one row for each circuit', async () => {
    const input = await parse(house);
    const result = await setup().service.calculate(input);
    const prices = {
      find: async () => [{ code: 'panel-20', price: 5000 }],
    } as unknown as Repository<MaterialPrice>;
    const materials = await new MaterialsService(prices).of(
      'u1',
      input,
      result,
    );
    const { data, filename } = await new ReportService().create(
      { title: 'Casa Ñandú', input, result, materials },
      'xlsx',
    );
    expect(filename).toBe('casa-nandu.xlsx');
    const book = new Workbook();
    await book.xlsx.load(data as unknown as ArrayBuffer);
    const ids = book.getWorksheet('Circuitos')!.getColumn(1).values.slice(2);
    expect(ids).toEqual(result.circuits.map((c) => c.id));

    const sheet = book.getWorksheet('Materiales')!;
    expect(sheet.rowCount).toBe(materials.lines.length + 2);
    expect(sheet.lastRow!.getCell(7).value).toBe(materials.low);
    expect(sheet.getColumn(5).values).toContain('Sin precio');
  });
});
