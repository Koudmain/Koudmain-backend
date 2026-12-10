import { Column, Model, Table, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { User } from '@/modules/users/models/user.model';
import { Company } from './company.model';

@Table({ tableName: 'company_member', timestamps: true, createdAt: false, updatedAt: 'updatedAt' })
export class CompanyMember extends Model {
  @Column({ type: DataType.INTEGER, primaryKey: true, autoIncrement: true })
  declare id: number;

  @Column({ field: 'created_at', type: DataType.DATE })
  declare createdAt: Date;

  @Column({ field: 'created_by', type: DataType.INTEGER })
  declare createdBy: number | null;

  @Column({ field: 'updated_at', type: DataType.DATE })
  declare updatedAt: Date;

  @Column({ field: 'updated_by', type: DataType.INTEGER })
  declare updatedBy: number | null;

  @ForeignKey(() => Company)
  @Column({ type: DataType.INTEGER, field: 'company_id' })
  declare companyId: number;

  @BelongsTo(() => Company)
  declare company: Company;

  @ForeignKey(() => User)
  @Column({ type: DataType.INTEGER, field: 'user_id' })
  declare userId: number;

  @BelongsTo(() => User)
  declare user: User;

  @Column({ type: DataType.STRING(50) })
  declare role: string;
}
