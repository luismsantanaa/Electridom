import { Injectable } from '@nestjs/common';
import { DataSource, Repository, IsNull, MoreThan, LessThan } from 'typeorm';
import { Session } from '../entities/session.entity';

@Injectable()
export class SessionRepository extends Repository<Session> {
  constructor(private dataSource: DataSource) {
    super(Session, dataSource.createEntityManager());
  }

  async findActiveByUserId(userId: string): Promise<Session[]> {
    return this.find({
      where: {
        userId,
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      },
      relations: ['user'],
      order: { creationDate: 'DESC' },
    });
  }

  async findActiveByJti(jti: string): Promise<Session | null> {
    return this.findOne({
      where: {
        jti,
        revokedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
      },
      relations: ['user'],
    });
  }

  async revokeByJti(jti: string): Promise<void> {
    await this.update({ jti }, { revokedAt: new Date() });
  }

  async revokeByUserId(userId: string): Promise<void> {
    await this.update(
      { userId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  async revokeById(sessionId: string): Promise<void> {
    await this.update({ id: sessionId }, { revokedAt: new Date() });
  }

  async cleanupExpiredSessions(): Promise<number> {
    const result = await this.delete({
      expiresAt: LessThan(new Date()),
    });
    return result.affected || 0;
  }
}
