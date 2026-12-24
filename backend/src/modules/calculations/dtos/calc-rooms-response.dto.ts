import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CargaCategoriaAmbienteDto {
  @ApiProperty({
    description: 'Categoría, con el nombre que usan los factores de demanda',
    example: 'electrodomesticos',
  })
  category: string;

  @ApiProperty({ description: 'load de la categoría en VA' })
  carga_va: number;
}

export class AmbienteResultDto {
  @ApiProperty({ description: 'name del environment' })
  name: string;

  @ApiProperty({ description: 'Área en metros cuadrados' })
  area_m2: number;

  @ApiProperty({ description: 'load total en VA' })
  carga_va: number;

  @ApiProperty({ description: 'Factor de potencia efectivo' })
  fp: number;

  @ApiPropertyOptional({ description: 'Observaciones del cálculo' })
  observaciones?: string;

  @ApiPropertyOptional({ description: 'Piso donde se encuentra' })
  level?: number;

  @ApiProperty({
    type: [CargaCategoriaAmbienteDto],
    description: 'Desglose de la load por categoría de demanda',
  })
  cargas_por_categoria: CargaCategoriaAmbienteDto[];
}

export class TotalesDto {
  @ApiProperty({ description: 'load total en VA' })
  carga_total_va: number;

  @ApiProperty({ description: 'load diversificada en VA' })
  carga_diversificada_va: number;

  @ApiProperty({ description: 'Corriente total en amperios' })
  corriente_total_a: number;

  @ApiProperty({ description: 'Tensión del system en voltios' })
  voltage_v: number;

  @ApiProperty({ description: 'Número de fases' })
  phases: number;
}

export class CalcRoomsResponseDto {
  @ApiProperty({
    type: [AmbienteResultDto],
    description: 'Resultados por environment',
  })
  environments: AmbienteResultDto[];

  @ApiProperty({ type: TotalesDto, description: 'Totales del cálculo' })
  totales: TotalesDto;

  @ApiPropertyOptional({
    description: 'circuit ramales (para futuras historias)',
  })
  circuits?: any[];

  @ApiPropertyOptional({ description: 'feeder (para futuras historias)' })
  feeder?: any;

  @ApiPropertyOptional({
    description: 'Puesta a tierra (para futuras historias)',
  })
  grounding?: any;
}
