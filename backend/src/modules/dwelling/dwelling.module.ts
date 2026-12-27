import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RulesAdminModule } from '../rules-admin/rules-admin.module';
import { DwellingController } from './dwelling.controller';
import { DwellingService } from './dwelling.service';
import { EquipmentItem } from './entities/equipment-item.entity';
import { ReportService } from './report/report.service';

@Module({
  imports: [RulesAdminModule, TypeOrmModule.forFeature([EquipmentItem])],
  controllers: [DwellingController],
  providers: [DwellingService, ReportService],
  exports: [DwellingService, ReportService],
})
export class DwellingModule {}
