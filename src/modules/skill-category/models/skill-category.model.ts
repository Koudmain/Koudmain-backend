import { Column, Model, Table, DataType } from 'sequelize-typescript';

@Table({ tableName: 'skill_category', timestamps: true, createdAt: false, updatedAt: 'updatedAt' })
export class SkillCategory extends Model {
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

  @Column({ type: DataType.STRING, unique: true })
  declare name: string;
}
