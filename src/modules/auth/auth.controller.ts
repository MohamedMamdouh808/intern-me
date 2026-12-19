import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Public, type TokenPair } from '@nestjs/authentication';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import {
  LoginDto,
  RefreshTokenDto,
  RegisterDto,
} from './auth.validation.js';

@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.CREATED)
  register(@Body() body: RegisterDto) {
    return this.authService.register(body.fullName, body.phone, body.password);
  }

  @Post('login')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  login(
    @Body() body: LoginDto,
    @Headers('x-client-type') clientType: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.issueLogin(body.phone, body.password, clientType, response);
  }

  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  refresh(
    @Body() body: RefreshTokenDto,
    @Req() request: Request,
    @Headers('x-client-type') clientType: string | undefined,
    @Headers('x-csrf-token') csrfToken: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const isWeb = this.isWebClient(clientType);
    if (isWeb) this.validateCsrf(request, csrfToken);

    const refreshToken = isWeb
      ? this.readCookie(request, 'refresh_token')
      : body.refreshToken;

    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    return this.authService
      .refresh(refreshToken)
      .then((tokens) => this.deliverTokens(tokens, isWeb, response));
  }

  @Post('revoke')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @Body() body: RefreshTokenDto,
    @Req() request: Request,
    @Headers('x-client-type') clientType: string | undefined,
    @Headers('x-csrf-token') csrfToken: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const isWeb = this.isWebClient(clientType);
    if (isWeb) this.validateCsrf(request, csrfToken);

    const refreshToken = isWeb
      ? this.readCookie(request, 'refresh_token')
      : body.refreshToken;

    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required');
    }

    await this.authService.revoke(refreshToken);
    if (isWeb) this.clearCookies(response);
  }

  private async issueLogin(
    phone: string,
    password: string,
    clientType: string | undefined,
    response: Response,
  ) {
    const tokens = await this.authService.login(phone, password);
    return this.deliverTokens(
      tokens,
      this.isWebClient(clientType),
      response,
    );
  }

  private isWebClient(clientType: string | undefined): boolean {
    return clientType?.toLowerCase() !== 'mobile';
  }

  private deliverTokens(
    tokens: TokenPair,
    isWeb: boolean,
    response: Response,
  ): WebTokenResponse | TokenPair {
    if (!isWeb) return tokens;

    const csrfToken = randomBytes(32).toString('base64url');
    response.cookie('refresh_token', tokens.refreshToken, this.cookieOptions(true));
    response.cookie('csrf_token', csrfToken, this.cookieOptions(false));

    return {
      accessToken: tokens.accessToken,
      expiresIn: tokens.expiresIn,
    };
  }

  private validateCsrf(request: Request, csrfToken: string | undefined): void {
    const cookieToken = this.readCookie(request, 'csrf_token');
    if (!cookieToken || !csrfToken) throw new ForbiddenException('Invalid CSRF token');

    const cookieBuffer = Buffer.from(cookieToken);
    const headerBuffer = Buffer.from(csrfToken);
    if (
      cookieBuffer.length !== headerBuffer.length ||
      !timingSafeEqual(cookieBuffer, headerBuffer)
    ) {
      throw new ForbiddenException('Invalid CSRF token');
    }
  }

  private readCookie(request: Request, name: string): string | undefined {
    const header = request.headers.cookie;
    if (!header) return undefined;

    const cookie = header
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`));

    return cookie ? decodeURIComponent(cookie.slice(name.length + 1)) : undefined;
  }

  private cookieOptions(httpOnly: boolean) {
    return {
      httpOnly,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict' as const,
      path: '/api/v1/auth',
    };
  }

  private clearCookies(response: Response): void {
    response.clearCookie('refresh_token', this.cookieOptions(true));
    response.clearCookie('csrf_token', this.cookieOptions(false));
  }
}

interface WebTokenResponse {
  accessToken: string;
  expiresIn: number;
}
