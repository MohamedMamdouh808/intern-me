import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AuthenticationRegistry,
  AuthenticationStorage,
  JwtBearerProvider,
  PasswordHasher,
  TokenService,
  type JwtClaims,
  type RefreshTokenRecord,
  type RefreshTokenStore,
  type TokenPair,
} from '@nestjs/authentication';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../Database/prisma.service.js';
import { normalizePhone } from './auth.validation.js';

export const AUTH_USER_REPOSITORY = Symbol('AUTH_USER_REPOSITORY');
export const AUTH_REFRESH_TOKEN_READER = Symbol('AUTH_REFRESH_TOKEN_READER');

function hashRefreshToken(refreshToken: string): string {
  return createHash('sha256').update(refreshToken).digest('base64url');
}

export interface AuthUser {
  id: string;
  fullName: string;
  phone: string;
  active: boolean;
}

export interface AuthCredentials {
  user: AuthUser;
  passwordHash: string;
}

export interface AuthUserRepository {
  create(input: {
    fullName: string;
    phone: string;
    passwordHash: string;
  }): Promise<AuthUser>;
  findCredentialsByPhone(phone: string): Promise<AuthCredentials | null>;
  findById(id: string): Promise<AuthUser | null>;
}

export interface AuthRefreshTokenReader {
  getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined>;
}

export class AuthUserAlreadyExistsError extends Error {}

function isUniqueConstraintError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if (!('code' in error)) return false;
  return error.code === 'P2002';
}

export interface RegisterResult {
  id: string;
  fullName: string;
  phone: string;
  active: boolean;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(AUTH_USER_REPOSITORY)
    private readonly users: AuthUserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenService: TokenService,
    @Inject(AUTH_REFRESH_TOKEN_READER)
    private readonly refreshTokens: AuthRefreshTokenReader,
  ) {}

  async register(
    fullName: string,
    phone: string,
    password: string,
  ): Promise<RegisterResult> {
    const passwordHash = await this.passwordHasher.hash(password);

    try {
      const user = await this.users.create({
        fullName: fullName.trim(),
        phone: normalizePhone(phone),
        passwordHash,
      });

      return this.toRegisterResult(user);
    } catch (error: unknown) {
      if (error instanceof AuthUserAlreadyExistsError) {
        throw new ConflictException('Phone number is already registered');
      }

      throw error;
    }
  }

  async login(phone: string, password: string): Promise<TokenPair> {
    const credentials = await this.users.findCredentialsByPhone(
      normalizePhone(phone),
    );
    const validPassword = await this.passwordHasher.verify(
      password,
      credentials?.passwordHash,
    );

    if (!validPassword || !credentials || !credentials.user.active) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.tokenService.issue(credentials.user.id, { method: 'password' });
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const record = await this.refreshTokens.getRefreshToken(
      hashRefreshToken(refreshToken),
    );

    if (!record) throw new UnauthorizedException('Invalid refresh token');

    const user = await this.users.findById(record.userId);
    if (!user || !user.active) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return this.tokenService.refresh(refreshToken);
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.tokenService.revoke(refreshToken);
  }

  private toRegisterResult(user: AuthUser): RegisterResult {
    return {
      id: user.id,
      fullName: user.fullName,
      phone: user.phone,
      active: user.active,
    };
  }
}

@Injectable()
export class PrismaAuthRepository implements AuthUserRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: {
    fullName: string;
    phone: string;
    passwordHash: string;
  }): Promise<AuthUser> {
    try {
      const user = await this.prisma.user.create({
        data: {
          fullName: input.fullName,
          phone: input.phone,
          passwordHash: input.passwordHash,
        },
        select: {
          id: true,
          fullName: true,
          phone: true,
          active: true,
        },
      });

      return user;
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AuthUserAlreadyExistsError();
      }

      throw error;
    }
  }

  async findCredentialsByPhone(
    phone: string,
  ): Promise<AuthCredentials | null> {
    const user = await this.prisma.user.findUnique({
      where: { phone },
      select: {
        id: true,
        fullName: true,
        phone: true,
        passwordHash: true,
        active: true,
      },
    });

    if (!user) return null;

    return {
      user: {
        id: user.id,
        fullName: user.fullName,
        phone: user.phone,
        active: user.active,
      },
      passwordHash: user.passwordHash,
    };
  }

  async findById(id: string): Promise<AuthUser | null> {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        fullName: true,
        phone: true,
        active: true,
      },
    });
  }
}

@Injectable()
export class PrismaRefreshTokenStore implements RefreshTokenStore {
  constructor(private readonly prisma: PrismaService) {}

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const session = await this.prisma.authSession.findUnique({
      where: { tokenHash: id },
    });

    if (!session) return undefined;

    const record: RefreshTokenRecord = {
      id: session.tokenHash,
      familyId: session.familyId,
      userId: session.userId,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      familyExpiresAt: session.familyExpiresAt,
    };

    if (session.usedAt) {
      return { ...record, usedAt: session.usedAt };
    }

    return record;
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.prisma.authSession.create({
      data: {
        userId: record.userId,
        tokenHash: record.id,
        familyId: record.familyId,
        expiresAt: record.expiresAt,
        familyExpiresAt: record.familyExpiresAt,
      },
    });
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const result = await this.prisma.authSession.updateMany({
      where: {
        tokenHash: id,
        usedAt: null,
      },
      data: { usedAt: at },
    });

    return result.count === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: {
        familyId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const session = await this.prisma.authSession.findFirst({
      where: {
        familyId,
        revokedAt: { not: null },
      },
      select: { id: true },
    });

    return session !== null;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }
}

@Injectable()
export class AuthStorage {
  constructor(
    storage: AuthenticationStorage,
    refreshTokens: PrismaRefreshTokenStore,
  ) {
    storage.registerSource({ refreshTokens });
  }
}

@Injectable()
export class AuthProvider extends JwtBearerProvider<AuthUser> {
  constructor(
    @Inject(AUTH_USER_REPOSITORY)
    private readonly users: AuthUserRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 1 });
  }

  protected validate(claims: JwtClaims): Promise<AuthUser | null> {
    if (!claims.sub) return Promise.resolve(null);

    return this.users.findById(claims.sub).then((user) => {
      if (!user || !user.active) return null;
      return user;
    });
  }
}
