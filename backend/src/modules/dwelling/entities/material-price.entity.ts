import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseAuditEntity } from '../../../common/entities/base-audit.entity';
import { User } from '../../users/entities/user.entity';

/** What a user pays for a material, used in every project of theirs. */
@Entity({ name: 'material_prices' })
@Index('IDX_MATERIAL_PRICE_OWNER_CODE', ['ownerId', 'code'], { unique: true })
export class MaterialPrice extends BaseAuditEntity {
  @Column({ name: 'owner_id', type: 'uuid' })
  ownerId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'owner_id',
    foreignKeyConstraintName: 'FK_MATERIAL_PRICE_OWNER',
  })
  owner?: User;

  @Column({ length: 60 })
  code: string;

  /** Dominican pesos per unit of the bill. */
  @Column({ type: 'double precision' })
  price: number;
}
