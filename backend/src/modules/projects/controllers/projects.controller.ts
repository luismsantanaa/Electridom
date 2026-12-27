import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { User } from '../../users/entities/user.entity';
import {
  CreateProjectDto,
  CreateVersionDto,
  ListProjectsDto,
  ReportQueryDto,
  UpdateProjectDto,
} from '../dtos/project.dto';
import { AiProposalsService } from '../services/ai-proposals.service';
import { ProjectsAppService } from '../services/projects-app.service';

/** Un identificador que no es un UUID no corresponde a ningún registro. */
const uuidOr404 = new ParseUUIDPipe({
  errorHttpStatusCode: HttpStatus.NOT_FOUND,
});

@ApiTags('Proyectos')
@ApiBearerAuth()
@Controller('v1/projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsAppService,
    private readonly aiProposals: AiProposalsService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Crear un proyecto, con su primera corrida si ya existe',
  })
  create(@CurrentUser() user: User, @Body() dto: CreateProjectDto) {
    return this.projects.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Listar los proyectos del usuario' })
  list(@CurrentUser() user: User, @Query() params: ListProjectsDto) {
    return this.projects.list(user.id, params);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Totales para el dashboard' })
  stats(@CurrentUser() user: User) {
    return this.projects.stats(user.id);
  }

  @Get('ai-status')
  @ApiOperation({
    summary: 'Si hay IA configurada y cuántas consultas quedan hoy',
  })
  aiStatus(@CurrentUser() user: User) {
    return this.aiProposals.status(user.id);
  }

  @Get(':projectId')
  @ApiOperation({ summary: 'Un proyecto y la lista de sus versiones' })
  get(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
  ) {
    return this.projects.get(user.id, projectId);
  }

  @Patch(':projectId')
  @ApiOperation({
    summary: 'Cambiar nombre o descripción, archivar o restaurar',
  })
  update(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projects.update(user.id, projectId, dto);
  }

  @Delete(':projectId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar un proyecto con todas sus versiones' })
  remove(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
  ): Promise<void> {
    return this.projects.remove(user.id, projectId);
  }

  @Post(':projectId/versions')
  @ApiOperation({ summary: 'Calcular y guardar otra versión' })
  addVersion(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
    @Body() dto: CreateVersionDto,
  ) {
    return this.projects.addVersion(user.id, projectId, dto);
  }

  @Get(':projectId/versions/:versionId')
  @ApiOperation({ summary: 'Una versión completa, con su diagrama unifilar' })
  getVersion(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
    @Param('versionId', uuidOr404) versionId: string,
  ) {
    return this.projects.getVersion(user.id, projectId, versionId);
  }

  @Post(':projectId/versions/:versionId/ai-proposal')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Pedir a la IA cambios en los circuitos',
    description:
      'Envía equipos y circuitos, sin el nombre del proyecto ni del usuario. No cambia la versión',
  })
  askAi(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
    @Param('versionId', uuidOr404) versionId: string,
  ) {
    return this.aiProposals.create(user.id, projectId, versionId);
  }

  @Get(':projectId/versions/:versionId/report')
  @ApiOperation({ summary: 'Reporte de una versión en PDF o Excel' })
  async report(
    @CurrentUser() user: User,
    @Param('projectId', uuidOr404) projectId: string,
    @Param('versionId', uuidOr404) versionId: string,
    @Query() { format }: ReportQueryDto,
  ): Promise<StreamableFile> {
    const file = await this.projects.report(
      user.id,
      projectId,
      versionId,
      format,
    );
    return new StreamableFile(file.data, {
      type: file.type,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }
}
