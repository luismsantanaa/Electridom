import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseAuditEntity } from '../../../common/entities/base-audit.entity';
import { User } from '../../users/entities/user.entity';
import type { Connection, EquipmentKind } from '../engine/types';

/** Equipment a user added to the catalog. */
@Entity({ name: 'equipment_items' })
@Index('IDX_EQUIPMENT_OWNER_NAME', ['ownerId', 'name'], { unique: true })
export class EquipmentItem extends BaseAuditEntity {
  @Column({ name: 'owner_id', type: 'uuid' })
  ownerId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner?: User;

  @Column({ length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  kind: EquipmentKind;

  @Column({ type: 'double precision' })
  watts: number;

  @Column({ type: 'varchar', length: 12 })
  connection: Connection;

  @Column({ name: 'average_watts', type: 'double precision', nullable: true })
  averageWatts?: number | null;

  @Column({ name: 'hours_per_day', type: 'double precision', nullable: true })
  hoursPerDay?: number | null;
}
