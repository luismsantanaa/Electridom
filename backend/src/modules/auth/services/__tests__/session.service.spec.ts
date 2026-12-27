import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '../../../users/entities/user.entity';
import { Session } from '../../entities/session.entity';
import { SessionRepository } from '../../repositories/session.repository';
import { SessionService } from '../session.service';

const user = { id: 'user-1', username: 'ana' } as User;

/** A repository in memory, with the rule of the table: two sessions never share a hash. */
class Sessions {
  rows = new Map<string, Session>();
  create = (values: Partial<Session>) => Object.assign(new Session(), values);
  save = async (session: Session) => {
    for (const other of this.rows.values()) {
      if (
        other.id !== session.id &&
        other.refreshHash === session.refreshHash
      ) {
        throw new Error('duplicate refreshHash');
      }
    }
    this.rows.set(session.id, session);
    return session;
  };
  update = async (id: string, values: Partial<Session>) => {
    Object.assign(this.rows.get(id)!, values);
  };
  findOne = async ({ where }: { where: { id: string } }) =>
    this.rows.get(where.id) ?? null;
  findActiveByJti = async (jti: string) =>
    [...this.rows.values()].find((s) => s.jti === jti && !s.revokedAt) ?? null;
  revokeById = async (id: string) => this.update(id, { revokedAt: new Date() });
}

function setup(settings: Record<string, string> = { REFRESH_SALT: 'sal' }) {
  const sessions = new Sessions();
  const config = {
    get: (name: string, fallback?: string) => settings[name] ?? fallback,
  } as unknown as ConfigService;
  return {
    sessions,
    service: new SessionService(
      sessions as unknown as SessionRepository,
      config,
    ),
  };
}

describe('SessionService', () => {
  it('opens a session that its own token can use, and stores only the hash', async () => {
    const { service, sessions } = setup();
    const { session, refreshToken } = await service.createSession(
      user,
      'nav',
      '1',
      'j1',
    );

    expect((await service.validateRefreshToken(refreshToken)).id).toBe(
      session.id,
    );
    expect(JSON.stringify([...sessions.rows.values()])).not.toContain(
      refreshToken,
    );
  });

  it('opens two sessions at the same moment', async () => {
    const { service, sessions } = setup();
    await Promise.all(
      ['j1', 'j2'].map((j) => service.createSession(user, 'nav', '1', j)),
    );
    expect(sessions.rows.size).toBe(2);
  });

  it.each([
    ['45s', 45],
    ['15m', 900],
    ['2h', 7200],
    ['30d', 2592000],
    ['60', 60],
  ])('lasts what REFRESH_TTL says: %s', async (ttl, seconds) => {
    const { service } = setup({ REFRESH_SALT: 'sal', REFRESH_TTL: ttl });
    const { session } = await service.createSession(user, 'nav', '1', 'j1');
    const left = (session.expiresAt.getTime() - Date.now()) / 1000;
    expect(Math.abs(left - seconds)).toBeLessThan(5);
  });

  it('refuses a token that is not the one of its session', async () => {
    const { service } = setup();
    const { session } = await service.createSession(user, 'nav', '1', 'j1');
    const forged = service.generateRefreshToken(session.id);
    await expect(service.validateRefreshToken(forged)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it.each([
    '',
    'texto',
    Buffer.from('no-es-uuid.abc').toString('base64url'),
    Buffer.from('solo.').toString('base64url'),
  ])('refuses a malformed token: "%s"', async (token) => {
    const { service } = setup();
    await expect(service.validateRefreshToken(token)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('refuses a session that does not exist', async () => {
    const { service, sessions } = setup();
    const { refreshToken } = await service.createSession(
      user,
      'nav',
      '1',
      'j1',
    );
    sessions.rows.clear();
    await expect(service.validateRefreshToken(refreshToken)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('closes a session that expired', async () => {
    const { service, sessions } = setup();
    const { session, refreshToken } = await service.createSession(
      user,
      'nav',
      '1',
      'j1',
    );
    await sessions.update(session.id, {
      expiresAt: new Date(Date.now() - 1000),
    });
    await expect(service.validateRefreshToken(refreshToken)).rejects.toThrow(
      'expired',
    );
    expect(sessions.rows.get(session.id)!.revokedAt).toBeInstanceOf(Date);
  });

  it('signs out, and ignores a token it does not understand', async () => {
    const { service } = setup();
    const { refreshToken } = await service.createSession(
      user,
      'nav',
      '1',
      'j1',
    );
    await service.revokeSession('');
    await service.revokeSession('basura');
    expect(await service.isSessionActive('j1')).toBe(true);
    await service.revokeSession(refreshToken);
    expect(await service.isSessionActive('j1')).toBe(false);
    await expect(service.validateRefreshToken(refreshToken)).rejects.toThrow(
      'revoked',
    );
  });

  it('uses each token once: the old one stops working and both sessions stay linked', async () => {
    const { service, sessions } = setup();
    const first = await service.createSession(user, 'nav', '1', 'j1');
    const second = await service.rotateSession(
      first.session,
      user,
      'nav',
      '1',
      'j2',
    );

    await expect(
      service.validateRefreshToken(first.refreshToken),
    ).rejects.toThrow('rotated');
    expect((await service.validateRefreshToken(second.refreshToken)).id).toBe(
      second.session.id,
    );
    expect(sessions.rows.get(first.session.id)!.rotatedTo).toBe(
      second.session.id,
    );
    expect(sessions.rows.get(second.session.id)!.rotatedFrom).toBe(
      first.session.id,
    );
  });

  it('does not work without its salt', async () => {
    const { service } = setup({});
    await expect(service.createSession(user, 'nav', '1', 'j1')).rejects.toThrow(
      'Error interno',
    );
  });
});
