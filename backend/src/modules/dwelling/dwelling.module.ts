import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RulesAdminModule } from '../rules-admin/rules-admin.module';
import { DwellingController } from './dwelling.controller';
import { DwellingService } from './dwelling.service';
import { EquipmentItem } from './entities/equipment-item.entity';
import { MaterialPrice } from './entities/material-price.entity';
import { MaterialsService } from './materials/materials.service';
import { ReportService } from './report/report.service';

@Module({
  imports: [
    RulesAdminModule,
    TypeOrmModule.forFeature([EquipmentItem, MaterialPrice]),
  ],
  controllers: [DwellingController],
  providers: [DwellingService, MaterialsService, ReportService],
  exports: [DwellingService, MaterialsService, ReportService],
})
export class DwellingModule {}
