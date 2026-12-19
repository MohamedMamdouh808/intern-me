import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { ThrottlerModule } from '@nestjs/throttler';
import { DatabaseModule } from '../../Database/database.module.js';
import { AuthController } from './auth.controller.js';
import {
  AUTH_USER_REPOSITORY,
  AUTH_REFRESH_TOKEN_READER,
  AuthProvider,
  AuthService,
  AuthStorage,
  PrismaAuthRepository,
  PrismaRefreshTokenStore,
} from './auth.service.js';

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is required');
  return secret;
}

@Module({
  imports: [
    DatabaseModule,
    AuthenticationModule.forRoot({
      globalGuard: true,
      accessToken: {
        key: getJwtSecret(),
        ttl: '15m',
      },
      refreshToken: {
        ttl: '14d',
        absoluteTtl: '30d',
      },
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 10 }],
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthProvider,
    AuthStorage,
    PrismaAuthRepository,
    PrismaRefreshTokenStore,
    {
      provide: AUTH_USER_REPOSITORY,
      useExisting: PrismaAuthRepository,
    },
    {
      provide: AUTH_REFRESH_TOKEN_READER,
      useExisting: PrismaRefreshTokenStore,
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
