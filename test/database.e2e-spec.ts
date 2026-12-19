import { describe, it, expect } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

describe('Database Integration', () => {
  it('should connect to the test database', async () => {
    const url = process.env.DATABASE_URL_TEST;

    if (!url) {
      throw new Error('DATABASE_URL_TEST is required');
    }

    const parsedUrl = new URL(url);

    if (
      parsedUrl.hostname !== '127.0.0.1' &&
      parsedUrl.hostname !== 'localhost'
    ) {
      throw new Error('Tests must use a local database');
    }

    if (parsedUrl.pathname !== '/pharmacy_test') {
      throw new Error('Tests must use pharmacy_test');
    }

    const adapter = new PrismaPg({
      connectionString: url,
      max: 2,
    });

    const prisma = new PrismaClient({ adapter });

    try {
      await prisma.$connect();

      const result = await prisma.$queryRaw`SELECT 1`;

      expect(result).toBeDefined();
    } finally {
      await prisma.$disconnect();
    }
  });
});