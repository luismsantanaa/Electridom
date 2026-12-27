import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles, UserRole } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { User } from '../users/entities/user.entity';
import {
  CatalogItemDto,
  ChangeRulesDto,
  DwellingInputDto,
  ReportRequestDto,
} from './dtos/dwelling-input.dto';
import { DwellingService } from './dwelling.service';
import { oneLineDiagram } from './report/one-line-diagram';
import { ReportService } from './report/report.service';

@ApiTags('Cálculo de viviendas')
@ApiBearerAuth()
@Controller('v1/dwelling')
export class DwellingController {
  constructor(
    private readonly dwellingService: DwellingService,
    private readonly reportService: ReportService,
  ) {}

  @Post('calculate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Calcular la instalación completa de una vivienda',
    description:
      'Demanda, circuitos, protecciones, alimentador, tierra, revisión y diagrama unifilar',
  })
  async calculate(@Body() input: DwellingInputDto) {
    const result = await this.dwellingService.calculate(input);
    return {
      result,
      diagram: oneLineDiagram('Vivienda', input.service, result),
    };
  }

  @Post('report')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reporte en PDF o Excel sin guardar un proyecto' })
  async report(@Body() request: ReportRequestDto): Promise<StreamableFile> {
    const result = await this.dwellingService.calculate(request.input);
    const file = await this.reportService.create(
      { title: request.title, input: request.input, result },
      request.format,
    );
    return new StreamableFile(file.data, {
      type: file.type,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  @Get('rules')
  @ApiOperation({
    summary: 'Reglas de la norma, con su artículo y valor actual',
  })
  rules() {
    return this.dwellingService.rules();
  }

  @Put('rules')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN, UserRole.INGENIERO)
  @ApiOperation({
    summary: 'Cambiar valores de la norma para los cálculos nuevos',
  })
  changeRules(@CurrentUser() user: User, @Body() dto: ChangeRulesDto) {
    return this.dwellingService.changeRules(user.email, dto);
  }

  @Get('equipment')
  @ApiOperation({ summary: 'Catálogo de equipos comunes y los del usuario' })
  catalog(@CurrentUser() user: User) {
    return this.dwellingService.catalog(user.id);
  }

  @Post('equipment')
  @ApiOperation({ summary: 'Agregar un equipo propio al catálogo' })
  addToCatalog(@CurrentUser() user: User, @Body() item: CatalogItemDto) {
    return this.dwellingService.saveToCatalog(user.id, item);
  }

  @Delete('equipment/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Quitar un equipo propio del catálogo' })
  removeFromCatalog(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.dwellingService.removeFromCatalog(user.id, id);
  }
}
