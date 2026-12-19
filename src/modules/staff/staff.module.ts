import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../Database/database.module.js';
import { StaffController } from './staff.controller.js';
import { StaffService } from './staff.service.js';
import { ActiveStaffGuard } from './active-staff.guard.js';

@Module({
  imports: [DatabaseModule],
  controllers: [StaffController],
  providers: [StaffService, ActiveStaffGuard],
  exports: [StaffService, ActiveStaffGuard],
})
export class StaffModule {}
