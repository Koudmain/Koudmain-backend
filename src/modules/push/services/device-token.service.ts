import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { DeviceToken } from '@/modules/push/models/device-token.model';
import { DeviceTokenPlatform } from '@/modules/push/models/device-token-platform.enum';

@Injectable()
export class DeviceTokenService {
  constructor(@InjectModel(DeviceToken) private readonly deviceTokenModel: typeof DeviceToken) {}

  async registerToken(
    userId: number,
    token: string,
    platform: DeviceTokenPlatform,
  ): Promise<DeviceToken> {
    const [deviceToken] = await this.deviceTokenModel.upsert(
      { userId, token, platform, updatedAt: new Date() },
      { conflictFields: ['token'] },
    );
    return deviceToken;
  }

  async getTokensByUserIds(userIds: number[]): Promise<DeviceToken[]> {
    if (userIds.length === 0) return [];
    return this.deviceTokenModel.findAll({ where: { userId: userIds } });
  }

  async removeToken(token: string): Promise<void> {
    await this.deviceTokenModel.destroy({ where: { token } });
  }

  // Filtré sur userId : un utilisateur ne peut pas désenregistrer l'appareil d'un autre.
  async removeTokenForUser(userId: number, token: string): Promise<void> {
    await this.deviceTokenModel.destroy({ where: { token, userId } });
  }

  async removeAllForUser(userId: number): Promise<void> {
    await this.deviceTokenModel.destroy({ where: { userId } });
  }
}
