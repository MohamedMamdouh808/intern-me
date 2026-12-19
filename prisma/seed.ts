
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { normalizePhone } from '../src/modules/auth/auth.validation.js';
import { PrismaService } from '../src/Database/prisma.service.js';

async function bootstrap() {
  if (process.env.CONFIRM_CHAIN_ADMIN_SEED !== 'YES') {
    throw new Error('Chain Admin seed confirmation is required');
  }

  const fullName = process.env.CHAIN_ADMIN_NAME;
  const phone = process.env.CHAIN_ADMIN_PHONE;
  const password = process.env.CHAIN_ADMIN_PASSWORD;
  const employeeCode = process.env.CHAIN_ADMIN_EMPLOYEE_CODE;
  const hiredAt = process.env.CHAIN_ADMIN_HIRED_AT;

  if (!fullName || !phone || !password || !employeeCode || !hiredAt) {
    throw new Error('Missing required Chain Admin environment variables');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(hiredAt)) {
    throw new Error('CHAIN_ADMIN_HIRED_AT must use YYYY-MM-DD');
  }

  const date = new Date(`${hiredAt}T00:00:00.000Z`);

  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid hiring date');
  }

  const app = await NestFactory.createApplicationContext(AppModule);

  try {
    const authService = app.get(AuthService);
    const prisma = app.get(PrismaService);

    const normalizedPhone = normalizePhone(phone);

    const existingUser = await prisma.user.findUnique({
      where: { phone: normalizedPhone },
      include: {
        staff: {
          include: { staffRoles: true },
        },
      },
    });

    if (existingUser) {
      const alreadyAdmin = existingUser.staff?.staffRoles.some(
        (role) => role.role === 'admin' && role.branchId === null,
      );

      if (alreadyAdmin) {
        console.log('Chain Admin is already configured');
        return;
      }

      throw new Error(
        'Phone already belongs to an existing user. No permissions were changed.',
      );
    }

    const registered = await authService.register(
      fullName,
      normalizedPhone,
      password,
    );

    await prisma.$transaction(async (tx) => {
      const staff = await tx.staff.create({
        data: {
          userId: registered.id,
          employeeCode,
          hiredAt: date,
        },
      });

      await tx.staffRole.create({
        data: {
          staffId: staff.id,
          branchId: null,
          role: 'admin',
        },
      });
    });

    console.log('Chain Admin created successfully');
  } finally {
    await app.close();
  }
}

bootstrap().catch((error: unknown) => {
  console.error('Chain Admin seed failed:', error);
  process.exitCode = 1;
});
