import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { Application } from './models/application.model';
import { OutboxEvent } from './models/outbox-event.model';
import { NotificationDelivery } from './models/notification-delivery.model';
import { Publication } from '@/modules/publication/models/publication.model';
import { CompanyMember } from '@/modules/companies/models/company-member.model';
import { ApplicationService } from './services/application.service';
import { WorkerProfile } from '@/modules/workers/models/worker-profile.model';
import { WorkerDocument } from '@/modules/workers/models/worker-document.model';
import { Company } from '@/modules/companies/models/company.model';
import { Address } from '@/modules/address/address.model';
import { User } from '@/modules/users/models/user.model';
import { ApplicationController } from './controllers/application.controller';
import { WorkersModule } from '@/modules/workers/workers.module';
import { ChatModule } from '@/modules/chat/chat.module';
import { NotificationModule } from '@/modules/notification/notification.module';

@Module({
  imports: [
    SequelizeModule.forFeature([
      Application,
      OutboxEvent,
      NotificationDelivery,
      Publication,
      CompanyMember,
      WorkerProfile,
      WorkerDocument,
      Company,
      Address,
      User,
    ]),
    WorkersModule,
    ChatModule,
    NotificationModule,
  ],
  controllers: [ApplicationController],
  providers: [ApplicationService],
  exports: [SequelizeModule, ApplicationService],
})
export class ApplicationModule {}
