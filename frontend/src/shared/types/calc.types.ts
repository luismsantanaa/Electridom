// System config
export interface SystemConfig {
  voltage?: number;
  phases?: number;
  frequency?: number;
}

// CE-01: Rooms
export interface Surface {
  name: string;
  area_m2: number;
  level?: number;
}

export interface Consumption {
  name: string;
  environment: string;
  power_w: number;
  fp?: number;
  type?: 'iluminacion' | 'toma_general' | 'electrodomestico' | 'climatizacion' | 'especial';
}

export interface RoomsRequest {
  system?: SystemConfig;
  surfaces: Surface[];
  consumptions: Consumption[];
}

export interface EnvironmentResult {
  name: string;
  area_m2: number;
  carga_va: number;
  fp: number;
  observaciones?: string;
  level?: number;
  cargas_por_categoria: CategoryLoad[];
}

export interface RoomsTotals {
  carga_total_va: number;
  carga_diversificada_va: number;
  corriente_total_a: number;
  voltage_v: number;
  phases: number;
}

export interface RoomsResponse {
  environments: EnvironmentResult[];
  totales: RoomsTotals;
}

// CE-02: Demand
export interface CategoryLoad {
  category: string;
  carga_va: number;
  description?: string;
}

export interface DemandTotals {
  carga_total_va: number;
  voltage_v: number;
  phases: number;
}

export interface DemandRequest {
  cargas_por_categoria: CategoryLoad[];
  totales: DemandTotals;
  observaciones?: string[];
}

export interface DiversifiedLoad {
  category: string;
  carga_original_va: number;
  demand_factor: number;
  carga_diversificada_va: number;
  rango_aplicado?: string;
  observaciones?: string;
}

export interface DiversifiedTotals {
  carga_total_original_va: number;
  carga_total_diversificada_va: number;
  factor_diversificacion_efectivo: number;
  corriente_total_diversificada_a: number;
  ahorro_carga_va: number;
  porcentaje_ahorro: number;
  voltage_v: number;
  phases: number;
}

export interface DemandResponse {
  cargas_diversificadas: DiversifiedLoad[];
  totales_diversificados: DiversifiedTotals;
  observaciones_generales?: string[];
}

// CE-03: Circuits
export interface DiversifiedLoadInput {
  category: string;
  carga_diversificada_va: number;
  demand_factor?: number;
  description?: string;
  environment?: string;
  level?: number;
}

export interface ElectricSystem {
  voltage_v: number;
  phases: number;
  system_type: number;
  frequency?: number;
}

export interface CircuitsRequest {
  cargas_diversificadas: DiversifiedLoadInput[];
  system: ElectricSystem;
  observaciones?: string[];
  configuraciones?: {
    max_utilizacion_circuito?: number;
    separar_por_ambiente?: boolean;
    preferir_monofasico?: boolean;
  };
}

export interface CircuitResult {
  id_circuito: string;
  name: string;
  loads: { category: string; environment?: string }[];
  level?: number;
  carga_total_va: number;
  corriente_total_a: number;
  breaker: { amp: number; poles: number; curve: string };
  conductor: {
    calibre_awg: number;
    section_mm2: number;
    material: string;
    ampacity: number;
  };
  utilizacion_pct: number;
  voltage_v: number;
  phases: number;
  observaciones?: string[];
}

export interface CircuitsResponse {
  circuitos_ramales: CircuitResult[];
  resumen: {
    total_circuitos: number;
    carga_total_va: number;
    corriente_total_a: number;
    utilizacion_promedio_pct: number;
  };
  observaciones_generales?: string[];
}

// CE-04: Feeder
export type VoltageDropStatus = 'OK' | 'WARNING' | 'ERROR';

export interface FeederCircuitInput {
  id_circuito: string;
  name: string;
  corriente_total_a: number;
  carga_total_va: number;
  /** El backend asume 20 m si no se indica. */
  length_m?: number;
  /** Sección del conductor elegido en CE-03. */
  section_mm2?: number;
}

export interface FeederCircuitAnalysis {
  id_circuito: string;
  name: string;
  current_a: number;
  length_m: number;
  caida_tension_ramal_v: number;
  caida_tension_ramal_pct: number;
  estado: VoltageDropStatus;
  observaciones?: string[];
}

export interface FeederSystem {
  voltage_v: number;
  phases: number;
  corriente_total_a: number;
  carga_total_va: number;
}

export interface FeederParams {
  longitud_alimentador_m: number;
  material_conductor?: string;
  max_caida_ramal_pct?: number;
  max_caida_total_pct?: number;
}

export interface FeederRequest {
  circuitos_ramales: FeederCircuitInput[];
  system: FeederSystem;
  parameters: FeederParams;
  observaciones?: string[];
}

export interface FeederResponse {
  circuitos_analisis: FeederCircuitAnalysis[];
  feeder: {
    length_m: number;
    material: string;
    section_mm2: number;
    caida_tension_alimentador_pct: number;
    caida_tension_total_max_pct: number;
    estado: VoltageDropStatus;
    observaciones?: string[];
  };
  resumen: {
    limite_caida_ramal_pct: number;
    limite_caida_total_pct: number;
    circuitos_fuera_limite: number;
    estado_general: VoltageDropStatus;
  };
  observaciones_generales?: string[];
}

// CE-05: Grounding
export interface GroundingFeeder {
  current_a: number;
  section_mm2: number;
  material: string;
  length_m: number;
}

export interface GroundingParams {
  main_breaker_amp: number;
  tipo_instalacion?: string;
  tipo_sistema_tierra?: string;
  resistividad_suelo_ohm_m?: number;
}

export interface GroundingRequest {
  system: FeederSystem;
  feeder: GroundingFeeder;
  parameters: GroundingParams;
  observaciones?: string[];
}

export interface GroundingConductor {
  section_mm2: number;
  calibre_awg: string;
  material: string;
}

export interface GroundingResponse {
  /** EGC: conductor de protección de los equipos. */
  conductor_proteccion: GroundingConductor;
  /** GEC: conductor que va al electrodo de tierra. */
  conductor_tierra: GroundingConductor;
  sistema_tierra: {
    tipo_sistema: string;
    resistencia_maxima_ohm: number;
    numero_electrodos: number;
    tipo_electrodo: string;
    longitud_electrodo_m: number;
    separacion_electrodos_m: number;
  };
  observaciones_generales?: string[];
}

// Report: the server recalculates every step from its request
export interface ReportSteps {
  roomsData: RoomsRequest;
  demandData: DemandRequest;
  circuitsData: CircuitsRequest;
  feederData: FeederRequest;
  groundingData: GroundingRequest;
}

export interface ReportRequest extends ReportSteps {
  installationType?: string;
  electricalSystem?: string;
}

export interface ReportResponse {
  pdfBase64: string;
  excelBase64: string;
}
