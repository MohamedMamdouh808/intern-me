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
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Can } from '@nestjs/authorization';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  ApiPaginatedOkResponse,
  ApiStandardErrorResponses,
} from '../../common/decorators/api-standard-responses.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto.js';
import { BranchPolicy } from '../access-control/policies/branch.policy.js';
import type { AuthUser } from '../auth/auth.service.js';
import { ActiveStaffGuard } from './active-staff.guard.js';
import { StaffService } from './staff.service.js';
import {
  AssignStaffRoleDto,
  CreateStaffDto,
  ListStaffQueryDto,
  StaffResponseDto,
  StaffRoleSummaryDto,
  TerminateStaffDto,
  UpdateStaffDto,
} from './staff.validation.js';

type AuthenticatedRequest = Request & { user: AuthUser };

@ApiTags('Staff')
@ApiBearerAuth()
@Controller('staff')
@Can(BranchPolicy, 'chainAdmin')
@UseGuards(ThrottlerGuard, ActiveStaffGuard)
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a staff record linked 1-to-1 to a user' })
  @ApiCreatedResponse({
    description: 'Staff member created successfully',
    type: StaffResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  create(@Body() dto: CreateStaffDto) {
    return this.staffService.create(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List staff members with pagination and filters' })
  @ApiPaginatedOkResponse(StaffResponseDto, 'Paginated list of staff members')
  @ApiStandardErrorResponses([400, 401, 403])
  findAll(@Query() query: ListStaffQueryDto) {
    return this.staffService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single staff member by ID' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Staff record UUID' })
  @ApiOkResponse({
    description: 'Staff member retrieved successfully',
    type: StaffResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.staffService.findOne(id);
  }

  @Post(':staffId/roles')
  @ApiOperation({ summary: 'Assign a staff role as an active chain admin' })
  @ApiParam({ name: 'staffId', format: 'uuid' })
  @ApiCreatedResponse({ type: StaffRoleSummaryDto })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  assignRole(
    @Req() request: AuthenticatedRequest,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Body() dto: AssignStaffRoleDto,
  ) {
    return this.staffService.assignRole(request.user.id, staffId, dto);
  }

  @Get(':staffId/roles')
  @ApiOperation({
    summary: 'List staff role assignments as an active chain admin',
  })
  @ApiParam({ name: 'staffId', format: 'uuid' })
  @ApiPaginatedOkResponse(
    StaffRoleSummaryDto,
    'Paginated staff role assignments',
  )
  @ApiStandardErrorResponses([400, 401, 403, 404])
  listRoles(
    @Req() request: AuthenticatedRequest,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.staffService.listRoles(request.user.id, staffId, query);
  }

  @Delete(':staffId/roles/:roleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove one staff role assignment as an active chain admin',
  })
  @ApiParam({ name: 'staffId', format: 'uuid' })
  @ApiParam({
    name: 'roleId',
    format: 'uuid',
    description: 'Role assignment UUID',
  })
  @ApiNoContentResponse({ description: 'Role assignment removed' })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  removeRole(
    @Req() request: AuthenticatedRequest,
    @Param('staffId', ParseUUIDPipe) staffId: string,
    @Param('roleId', ParseUUIDPipe) roleId: string,
  ) {
    return this.staffService.removeRole(request.user.id, staffId, roleId);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update employee code or hire date for non-terminated staff' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Staff record UUID' })
  @ApiOkResponse({
    description: 'Staff member updated successfully',
    type: StaffResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStaffDto) {
    return this.staffService.update(id, dto);
  }

  @Patch(':id/suspend')
  @ApiOperation({ summary: 'Suspend an active staff member without deleting history' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Staff record UUID' })
  @ApiOkResponse({
    description: 'Staff member suspended successfully',
    type: StaffResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  suspend(@Param('id', ParseUUIDPipe) id: string) {
    return this.staffService.suspend(id);
  }

  @Patch(':id/activate')
  @ApiOperation({ summary: 'Reactivate a suspended staff member' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Staff record UUID' })
  @ApiOkResponse({
    description: 'Staff member activated successfully',
    type: StaffResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  activate(@Param('id', ParseUUIDPipe) id: string) {
    return this.staffService.activate(id);
  }

  @Patch(':id/terminate')
  @ApiOperation({ summary: 'Terminate a staff member without deleting history' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'Staff record UUID' })
  @ApiOkResponse({
    description: 'Staff member terminated successfully',
    type: StaffResponseDto,
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  terminate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TerminateStaffDto,
  ) {
    return this.staffService.terminate(id, dto.terminatedAt);
  }
}
