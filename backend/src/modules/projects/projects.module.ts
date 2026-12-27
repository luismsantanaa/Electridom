import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DwellingModule } from '../dwelling/dwelling.module';
import { ProjectsController } from './controllers/projects.controller';
import { ProjectVersion } from './entities/project-version.entity';
import { Project } from './entities/project.entity';
import { ProjectsAppService } from './services/projects-app.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Project, ProjectVersion]),
    DwellingModule,
  ],
  controllers: [ProjectsController],
  providers: [ProjectsAppService],
  exports: [ProjectsAppService],
})
export class ProjectsModule {}
