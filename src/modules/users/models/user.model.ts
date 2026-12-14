import { Column, Model, Table, DataType, HasMany } from 'sequelize-typescript';
import { Review } from '@/modules/review/models/review.model';

export enum UserRole {
  WORKER = 'WORKER',
  EMPLOYER = 'EMPLOYER',
}

@Table({ tableName: 'user', timestamps: true, createdAt: false, updatedAt: 'updatedAt' })
export class User extends Model {
  @Column({ type: DataType.INTEGER, primaryKey: true })
  declare id: number;

  @Column({ type: DataType.STRING, allowNull: false })
  declare first_name: string;

  @Column({ type: DataType.STRING, allowNull: false })
  declare last_name: string;

  @Column({ type: DataType.STRING, allowNull: true })
  declare profile_picture_url: string | null;

  @HasMany(() => Review, 'rated_id')
  declare reviews: Review[];

  @Column({ type: DataType.STRING, unique: true, allowNull: false })
  declare email: string;

  @Column({ type: DataType.STRING, allowNull: false })
  declare password: string;

  @Column({
    type: DataType.ENUM(UserRole.WORKER, UserRole.EMPLOYER),
    allowNull: false,
  })
  declare role: UserRole;

  @Column({ field: 'phone_number', type: DataType.STRING, allowNull: true })
  declare phone_number: string | null;

  @Column({ field: 'birth_date', type: DataType.DATEONLY, allowNull: true })
  declare birth_date: string | null;

  @Column({ field: 'email_verified_at', type: DataType.DATE })
  declare email_verified_at: Date;

  @Column({ field: 'created_at', type: DataType.DATE })
  declare createdAt: Date;

  @Column({ field: 'created_by', type: DataType.INTEGER })
  declare createdBy: number | null;

  @Column({ field: 'updated_at', type: DataType.DATE })
  declare updatedAt: Date;

  @Column({ field: 'updated_by', type: DataType.INTEGER })
  declare updatedBy: number | null;
}
