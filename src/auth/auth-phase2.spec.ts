import { jest } from '@jest/globals';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('AuthService — Phase 2 exact passwords & refresh grace window', () => {
  const originalEnv = { ...process.env };

  let service: AuthService;
  let storedUser: any;
  let refreshRows: any[];
  let refreshSeq: number;
  let accessSeq: number;

  let mockUsers: any;
  let mockCache: any;
  let mockJwt: any;
  let mockRefreshRepo: any;

  beforeEach(() => {
    storedUser = null;
    refreshRows = [];
    refreshSeq = 0;
    accessSeq = 0;

    const store = new Map<string, any>();
    mockCache = {
      get: jest.fn(async (key: string) => store.get(key)),
      set: jest.fn(async (key: string, value: any) => {
        store.set(key, value);
      }),
      del: jest.fn(async (key: string) => {
        store.delete(key);
      }),
    };

    mockJwt = {
      sign: jest.fn(() => `access-jwt-${++accessSeq}`),
    };

    mockUsers = {
      findByEmail: jest.fn(async () => storedUser),
      findByEmailWithPassword: jest.fn(async () => storedUser),
      findByWhatsapp: jest.fn(async () => null),
      create: jest.fn(async (data: any) => {
        storedUser = {
          ...data,
          id: 'u-spaces',
          whatsappVerified: true,
          isActive: true,
          role: 'user',
          city: data.city ?? null,
        };
        return storedUser;
      }),
      save: jest.fn(async (user: any) => user),
    };

    mockRefreshRepo = {
      create: jest.fn((value: any) => value),
      save: jest.fn(async (value: any) => {
        if (!value.id) {
          value.id = `rt-${++refreshSeq}`;
        }
        if (!refreshRows.includes(value)) {
          refreshRows.push(value);
        }
        return value;
      }),
      findOne: jest.fn(async (options: any) => {
        const where = options?.where ?? {};
        return (
          refreshRows.find(
            (row) =>
              (where.tokenHash === undefined ||
                row.tokenHash === where.tokenHash) &&
              (where.id === undefined || row.id === where.id),
          ) ?? null
        );
      }),
      delete: jest.fn(async () => ({})),
    };

    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.TEST_META_WHATSAPP;
    process.env.ENABLE_TWILIO_WHATSAPP = 'false';

    service = new AuthService(
      mockJwt as any,
      mockUsers as any,
      mockCache as any,
      mockRefreshRepo as any,
    );
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('treats surrounding spaces as part of the password at register and login', async () => {
    await service.register({
      email: 'spaces@example.com',
      password: '  pass123  ',
      displayName: 'Spaces User',
      phoneNumber: '+212675629431',
    });

    expect(mockUsers.create).toHaveBeenCalledTimes(1);
    const created: any = (mockUsers.create as jest.Mock).mock.calls[0][0];
    expect(created.passwordHash).toBeTruthy();
    expect(created.passwordHash).not.toContain('pass123');

    const exactLogin: any = await service.loginWithEmail(
      'spaces@example.com',
      '  pass123  ',
    );
    expect(exactLogin.user.id).toBe('u-spaces');
    expect(exactLogin.accessToken).toBeTruthy();
    expect(exactLogin.refreshToken).toBeTruthy();

    await expect(
      service.loginWithEmail('spaces@example.com', 'pass123'),
    ).rejects.toThrow('E-mail ou mot de passe incorrect.');
  });

  it('rotates normally, accepts a replay inside the grace window, then rejects it after expiry', async () => {
    const user: any = {
      id: 'u-1',
      email: 'u1@example.com',
      displayName: 'User One',
      role: 'user',
      whatsappNumber: '+212600000001',
      whatsappVerified: true,
      isActive: true,
      city: null,
    };

    const first = await service.generateTokens(user);
    const firstRow = refreshRows.find(
      (row) => row.tokenHash === sha256(first.refreshToken),
    );
    expect(firstRow).toBeTruthy();
    firstRow.user = user;

    const beforeRotation = Date.now();
    const rotated = await service.refresh(first.refreshToken);
    const afterRotation = Date.now();

    expect(rotated.accessToken).toBeTruthy();
    expect(rotated.refreshToken).toBeTruthy();
    expect(rotated.refreshToken).not.toBe(first.refreshToken);
    expect(firstRow.revokedAt).toBeInstanceOf(Date);
    expect(firstRow.replacedById).toBeTruthy();
    expect(firstRow.graceUntil.getTime()).toBeGreaterThanOrEqual(
      beforeRotation,
    );
    expect(firstRow.graceUntil.getTime()).toBeLessThanOrEqual(
      afterRotation + 60_000,
    );

    const originalGraceUntil = firstRow.graceUntil.getTime();
    const replay = await service.refresh(first.refreshToken);

    expect(replay.accessToken).toBeTruthy();
    expect(replay.refreshToken).toBeTruthy();
    expect(replay.refreshToken).not.toBe(first.refreshToken);
    expect(replay.refreshToken).not.toBe(rotated.refreshToken);
    expect(firstRow.graceUntil.getTime()).toBe(originalGraceUntil);

    firstRow.graceUntil = new Date(Date.now() - 1_000);
    await expect(service.refresh(first.refreshToken)).rejects.toThrow(
      'Invalid, expired, or revoked refresh token.',
    );
  });

  it('logout with a just-rotated token also revokes its live successor', async () => {
    const user: any = {
      id: 'u-2',
      email: 'u2@example.com',
      displayName: 'User Two',
      role: 'user',
      whatsappNumber: '+212600000002',
      whatsappVerified: true,
      isActive: true,
      city: null,
    };

    const first = await service.generateTokens(user);
    const firstRow = refreshRows.find(
      (row) => row.tokenHash === sha256(first.refreshToken),
    );
    firstRow.user = user;

    const rotated = await service.refresh(first.refreshToken);
    const successorRow = refreshRows.find(
      (row) => row.tokenHash === sha256(rotated.refreshToken),
    );
    expect(successorRow).toBeTruthy();
    expect(successorRow.revokedAt).toBeFalsy();

    await service.logout(first.refreshToken);

    expect(firstRow.revokedAt).toBeInstanceOf(Date);
    expect(successorRow.revokedAt).toBeInstanceOf(Date);
  });
});
