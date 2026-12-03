import { Test, type TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaService } from './Database/prisma.service.js';

describe('AppController', () => {
  let appController: AppController;

  const prismaMock = {
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
  };

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('getHealth', () => {
    it('returns ok health payload for v1', () => {
      const result = appController.getHealth();
      expect(result.status).toBe('ok');
      expect(result.version).toBe('v1');
      expect(typeof result.timestamp).toBe('string');
    });
  });
});
