import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Delete,
  Req,
} from '@nestjs/common';

import type { Request } from 'express';

import { BranchesService } from './branches.service.js';
import type { AuthUser } from '../auth/auth.service.js';
import { CreateBranchDto } from './dto/create-branch.dto.js';
import { UpdateBranchDto } from './dto/update-branch.dto.js';

type AuthenticatedRequest = Request & {
  user: AuthUser;
};

@Controller('branches')
export class BranchesController {
  constructor(
    private readonly branchesService: BranchesService,
  ) {}

  // Create branch - Chain Admin only
  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateBranchDto,
  ) {
    await this.checkChainAdmin(request.user.id);

    return this.branchesService.create(dto);
  }

  // List all branches - Chain Admin only
  @Get()
  async findAll(@Req() request: AuthenticatedRequest) {
    await this.checkChainAdmin(request.user.id);

    return this.branchesService.findAll();
  }

  // Get one branch - Chain Admin or its Branch Manager
  @Get(':id')
  async findOne(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.checkBranchAccess(request.user.id, id);

    return this.branchesService.findOne(id);
  }

  // Update branch - Chain Admin only
  @Patch(':id')
  async update(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    await this.checkChainAdmin(request.user.id);

    return this.branchesService.update(id, dto);
  }

  // Archive branch - Chain Admin only
  @Delete(':id')
  async archive(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.checkChainAdmin(request.user.id);

    return this.branchesService.archive(id);
  }

  private async checkChainAdmin(userId: string): Promise<void> {
    const isAdmin =
      await this.branchesService.isChainAdmin(userId);

    if (!isAdmin) {
      throw new ForbiddenException(
        'Only Chain Admin can perform this operation',
      );
    }
  }

  private async checkBranchAccess(
    userId: string,
    branchId: string,
  ): Promise<void> {
    const isAdmin =
      await this.branchesService.isChainAdmin(userId);

    const isManager =
      await this.branchesService.isManagerOfBranch(
        userId,
        branchId,
      );

    if (!isAdmin && !isManager) {
      throw new ForbiddenException(
        'You do not have access to this branch',
      );
    }
  }
}