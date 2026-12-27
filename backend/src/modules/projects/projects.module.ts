import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DwellingModule } from '../dwelling/dwelling.module';
import { AuditLog } from '../../common/entities/audit-log.entity';
import { LlmModule } from '../llm/llm.module';
import { AiProposalsService } from './services/ai-proposals.service';
import { ProjectsController } from './controllers/projects.controller';
import { ProjectVersion } from './entities/project-version.entity';
import { Project } from './entities/project.entity';
import { ProjectsAppService } from './services/projects-app.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Project, ProjectVersion, AuditLog]),
    DwellingModule,
    LlmModule,
  ],
  controllers: [ProjectsController],
  providers: [ProjectsAppService, AiProposalsService],
  exports: [ProjectsAppService],
})
export class ProjectsModule {}
