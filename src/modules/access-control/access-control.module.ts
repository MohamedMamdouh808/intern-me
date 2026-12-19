import { Module } from '@nestjs/common';
import { AuthorizationModule } from '@nestjs/authorization';
import { AccessContextService } from './access-context.service.js';
import { BranchPolicy } from './policies/branch.policy.js';
import { DeliveryPolicy } from './policies/delivery.policy.js';
import { OrderPolicy } from './policies/order.policy.js';
import { PrescriptionPolicy } from './policies/prescription.policy.js';
import { ResourceAccessService } from './resource-access.service.js';

const policies = [
  OrderPolicy,
  PrescriptionPolicy,
  DeliveryPolicy,
  BranchPolicy,
];

/**
 * Authorization for the whole API.
 *
 * `AuthorizationModule` registers a global guard that DENIES every route that
 * declares no check, so a new endpoint can never be reachable by accident:
 * each handler needs `@Can(...)`, `@Can.Anyone()` or `@Public()`.
 *
 * Policies are plain providers here (not listed in `forRoot({ policies })`),
 * so they can inject AccessContextService; the library discovers any
 * `@Policy()` provider on its own.
 */
@Module({
  imports: [AuthorizationModule.forRoot()],
  providers: [AccessContextService, ResourceAccessService, ...policies],
  exports: [AccessContextService, ResourceAccessService],
})
export class AccessControlModule {}
