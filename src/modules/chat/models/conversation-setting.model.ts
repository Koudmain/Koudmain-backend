import { User } from '@/modules/users/models/user.model';
import { Column, Model, Table, ForeignKey, BelongsTo, DataType } from 'sequelize-typescript';
import { Conversation } from './conversation.model';

@Table({
  tableName: 'conversation_settings',
  timestamps: true,
  createdAt: false,
  updatedAt: 'updatedAt',
})
export class ConversationSetting extends Model {
  @ForeignKey(() => User)
  @Column({ field: 'user_id', primaryKey: true })
  declare userId: number;

  @ForeignKey(() => Conversation)
  @Column({ field: 'conversation_id', primaryKey: true })
  declare conversationId: number;

  @Column({ defaultValue: false })
  declare is_pinned: boolean;

  @Column({ defaultValue: false })
  declare is_deleted: boolean;

  @Column({ field: 'created_at', type: DataType.DATE })
  declare createdAt: Date;

  @Column({ field: 'updated_at', type: DataType.DATE })
  declare updatedAt: Date;

  @BelongsTo(() => Conversation)
  declare conversation: Conversation;
}
