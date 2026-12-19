import {
  Injectable,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';

import { PrismaService } from '../../Database/prisma.service.js';
import { CreateBranchDto } from './dto/create-branch.dto.js';
import { UpdateBranchDto } from './dto/update-branch.dto.js';

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  // Check Chain Admin permission
  async isChainAdmin(userId: string): Promise<boolean> {
    const role = await this.prisma.staffRole.findFirst({
      where: {
        role: 'admin',
        branchId: null,
        staff: {
          userId,
          status: 'active',
        },
      },
    });

    return role !== null;
  }

  // Check Branch Manager permission
  async isManagerOfBranch(
    userId: string,
    branchId: string,
  ): Promise<boolean> {
    const role = await this.prisma.staffRole.findFirst({
      where: {
        role: 'branch_manager',
        branchId,
        staff: {
          userId,
          status: 'active',
        },
      },
    });

    return role !== null;
  }

  // Create branch
  async create(dto: CreateBranchDto) {
    try {
      return await this.prisma.branch.create({
        data: dto,
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('Branch code already exists');
      }
      throw error;
    }
  }

  // Get all branches
  async findAll() {
    return this.prisma.branch.findMany({
      orderBy: { name: 'asc' },
    });
  }

  // Get one branch
  async findOne(id: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
    });

    if (!branch) {
      throw new NotFoundException('Branch not found');
    }

    return branch;
  }

  // Update branch
  async update(id: string, dto: UpdateBranchDto) {
    await this.findOne(id);

    try {
      return await this.prisma.branch.update({
        where: { id },
        data: dto,
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('Branch code already exists');
      }
      throw error;
    }
  }

  // Archive branch instead of deleting it
  async archive(id: string) {
    await this.findOne(id);

    return this.prisma.branch.update({
      where: { id },
      data: { active: false },
    });
  }

  // Prevent new operations on archived branches
  async ensureBranchIsActive(branchId: string): Promise<void> {
    const branch = await this.findOne(branchId);

    if (!branch.active) {
      throw new ConflictException(
        'This branch is archived and cannot accept new operations',
      );
    }
  }
}