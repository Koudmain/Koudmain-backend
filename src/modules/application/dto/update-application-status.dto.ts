import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { ApplicationStatus } from '@/modules/application/models/application.model';

export class UpdateApplicationStatusDto {
  @ApiProperty({
    description: 'Nouveau statut de la candidature',
    enum: [ApplicationStatus.ACCEPTED, ApplicationStatus.REJECTED],
    example: ApplicationStatus.ACCEPTED,
  })
  @IsIn([ApplicationStatus.ACCEPTED, ApplicationStatus.REJECTED])
  declare status: ApplicationStatus;
}
