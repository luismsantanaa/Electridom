import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Material, RuleCode, RULES } from '../engine/nec-2023';
import {
  Connection,
  CONNECTIONS,
  DwellingInput,
  EQUIPMENT_KINDS,
  EquipmentInput,
  EquipmentKind,
  ROOM_KINDS,
  RoomInput,
  RoomKind,
  Service,
  SERVICES,
} from '../engine/types';

export class RoomDto implements RoomInput {
  @ApiProperty({ example: 'Dormitorio principal' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 18.5 })
  @IsNumber()
  @Min(0.1)
  @Max(5000)
  areaM2: number;

  @ApiPropertyOptional({
    enum: ROOM_KINDS,
    description: 'Se deduce del nombre si falta',
  })
  @IsOptional()
  @IsIn(ROOM_KINDS)
  kind?: RoomKind;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(-3)
  @Max(20)
  level?: number;

  @ApiPropertyOptional({
    example: 12,
    description: 'Metros de cable desde el panel',
  })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(500)
  distanceM?: number;
}

export class EquipmentDto implements EquipmentInput {
  @ApiProperty({ example: 'Nevera' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 'Cocina' })
  @IsString()
  @IsNotEmpty()
  room: string;

  @ApiProperty({ enum: EQUIPMENT_KINDS })
  @IsIn(EQUIPMENT_KINDS)
  kind: EquipmentKind;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  quantity?: number;

  @ApiProperty({ example: 600, description: 'Potencia de placa por unidad' })
  @IsNumber()
  @Min(0)
  @Max(200000)
  watts: number;

  @ApiPropertyOptional({ example: 0.9 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(1)
  powerFactor?: number;

  @ApiPropertyOptional({ enum: CONNECTIONS, default: '120' })
  @IsOptional()
  @IsIn(CONNECTIONS)
  connection?: Connection;

  @ApiPropertyOptional({ description: 'Trabaja tres horas seguidas o más' })
  @IsOptional()
  @IsBoolean()
  continuous?: boolean;

  @ApiPropertyOptional({
    description: 'Los equipos con el mismo nombre de circuito van juntos',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  circuit?: string;

  @ApiPropertyOptional({ description: 'Consumo real, solo para la energía' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  averageWatts?: number;

  @ApiPropertyOptional({ example: 8 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(24)
  hoursPerDay?: number;
}

export class FeederDto {
  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(1000)
  lengthM?: number;

  @ApiPropertyOptional({ enum: ['Cu', 'Al'] })
  @IsOptional()
  @IsIn(['Cu', 'Al'])
  material?: Material;
}

export class ConditionsDto {
  @ApiPropertyOptional({ example: 35 })
  @IsOptional()
  @IsNumber()
  @Min(-10)
  @Max(60)
  ambientC?: number;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(40)
  conductorsPerConduit?: number;
}

export class DwellingInputDto implements DwellingInput {
  @ApiProperty({ enum: ['house', 'apartment'] })
  @IsIn(['house', 'apartment'])
  dwelling: 'house' | 'apartment';

  @ApiProperty({ enum: SERVICES })
  @IsIn(SERVICES)
  service: Service;

  @ApiProperty({ type: [RoomDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => RoomDto)
  rooms: RoomDto[];

  @ApiProperty({ type: [EquipmentDto] })
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => EquipmentDto)
  equipment: EquipmentDto[];

  @ApiPropertyOptional({ type: FeederDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => FeederDto)
  feeder?: FeederDto;

  @ApiPropertyOptional({ type: ConditionsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ConditionsDto)
  conditions?: ConditionsDto;
}

export const REPORT_FORMATS = ['pdf', 'xlsx'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export class ReportRequestDto {
  @ApiProperty({ example: 'Casa de dos niveles' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title: string;

  @ApiProperty({ enum: REPORT_FORMATS })
  @IsIn(REPORT_FORMATS)
  format: ReportFormat;

  @ApiProperty({ type: DwellingInputDto })
  @ValidateNested()
  @Type(() => DwellingInputDto)
  input: DwellingInputDto;
}

export class MaterialPriceDto {
  @ApiProperty({ example: 'cable-12' })
  @Matches(/^[a-z0-9/-]{1,60}$/)
  code: string;

  @ApiProperty({
    example: 18.5,
    nullable: true,
    description: 'En pesos por unidad. Sin precio vuelve al de referencia',
  })
  @ValidateIf((dto: MaterialPriceDto) => dto.price !== null)
  @IsNumber()
  @Min(0)
  @Max(100_000_000)
  price: number | null;
}

export class RuleValueDto {
  @ApiProperty({ enum: Object.keys(RULES) })
  @IsIn(Object.keys(RULES))
  code: RuleCode;

  @ApiProperty()
  @IsNumber()
  @Min(0.0001)
  @Max(1_000_000)
  value: number;
}

export class ChangeRulesDto {
  @ApiProperty({ example: 'Valores del reglamento local' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason: string;

  @ApiProperty({
    type: [RuleValueDto],
    description: 'Las que cambian. Las demás vuelven al valor de la norma',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RuleValueDto)
  rules: RuleValueDto[];
}

export class CatalogItemDto {
  @ApiProperty({ example: 'Aire de 12,000 BTU inverter' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiProperty({ enum: EQUIPMENT_KINDS })
  @IsIn(EQUIPMENT_KINDS)
  kind: EquipmentKind;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  @Max(200000)
  watts: number;

  @ApiProperty({ enum: CONNECTIONS })
  @IsIn(CONNECTIONS)
  connection: Connection;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  averageWatts?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(24)
  hoursPerDay?: number;
}
