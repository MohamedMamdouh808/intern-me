import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DatabaseModule } from './Database/database.module.js';
import { IdempotencyModule } from './idempotency/idempotency.module.js';
import { AccessControlModule } from './modules/access-control/access-control.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BranchesModule } from './modules/branches/branches.module.js';
import { StaffModule } from './modules/staff/staff.module.js';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    AccessControlModule,
    IdempotencyModule,
    BranchesModule,
    StaffModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
