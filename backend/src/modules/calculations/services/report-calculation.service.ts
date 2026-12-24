import { Injectable } from '@nestjs/common';
import { CalcReportRequestDto } from '../dtos/calc-report-request.dto';
import { CalcEngineService } from './calc-engine.service';
import { CircuitService } from './circuit.service';
import { DemandService } from './demand.service';
import { FeederAnalysisService } from './feeder-analysis.service';
import { GroundingService } from './grounding.service';
import { ReportRequest } from './report.service';

/**
 * Obtiene los resultados que muestra el reporte. Los calcula el servidor a
 * partir de los datos de entrada, en lugar de confiar en cifras del cliente.
 */
@Injectable()
export class ReportCalculationService {
  constructor(
    private readonly calcEngineService: CalcEngineService,
    private readonly demandService: DemandService,
    private readonly circuitService: CircuitService,
    private readonly feederAnalysisService: FeederAnalysisService,
    private readonly groundingService: GroundingService,
  ) {}

  async calcular(request: CalcReportRequestDto): Promise<ReportRequest> {
    const [roomsData, demandData, circuitsData, feederData, groundingData] =
      await Promise.all([
        request.roomsData &&
          this.calcEngineService.calcByRoom(request.roomsData),
        request.demandData && this.demandService.apply(request.demandData),
        request.circuitsData &&
          this.circuitService.groupIntoCircuits(request.circuitsData),
        request.feederData &&
          this.feederAnalysisService.analizar(request.feederData),
        request.groundingData &&
          this.groundingService.size(request.groundingData),
      ]);

    return {
      calculationId: request.calculationId,
      installationType: request.installationType,
      electricalSystem: request.electricalSystem,
      roomsData,
      demandData,
      circuitsData,
      feederData,
      groundingData,
    };
  }
}
