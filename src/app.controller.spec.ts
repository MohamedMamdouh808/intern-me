import { Test, type TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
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
