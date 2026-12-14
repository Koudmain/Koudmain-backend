import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApplicationService } from '@/modules/application/services/application.service';
import { ApplicationNotificationService } from '@/modules/notification/application/application-notification.service';
import { ApplyDto } from '@/modules/application/dto/apply.dto';
import { UpdateApplicationStatusDto } from '@/modules/application/dto/update-application-status.dto';
import { CheckEligibilityResponseDto } from '@/modules/application/dto/check-eligibility-response.dto';
import { GetApplicationsQueryDto } from '@/modules/application/dto/get-applications-query.dto';
import { UnreadCountQueryDto } from '@/modules/application/dto/unread-count-query.dto';
import { ApplicationStatus } from '@/modules/application/models/application.model';
import { currentUser } from '@/decorators/current-user.decorator';
import type { JwtPayload } from '@/decorators/current-user.decorator';
import { Roles } from '@/decorators/roles.decorator';
import { UserRole } from '@/modules/users/models/user.model';

@ApiTags('Application')
@ApiBearerAuth()
@Controller('applications')
export class ApplicationController {
  constructor(
    private readonly applicationService: ApplicationService,
    private readonly applicationNotificationService: ApplicationNotificationService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Lister les candidatures (réconciliation)',
    description:
      'Source de vérité en cas de notification (push/WebSocket) perdue. Filtrable par statut et/ou publication. ' +
      "Consulter les candidatures en attente d'une publication (sans statut, ou status=Pending) remet son compteur de non-lus à zéro.",
  })
  @ApiResponse({ status: 200, description: 'Candidatures récupérées avec succès.' })
  async get(@currentUser() user: JwtPayload, @Query() query: GetApplicationsQueryDto) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    const showsPendingApplications = !query.status || query.status === ApplicationStatus.PENDING;
    if (query.publicationId && showsPendingApplications) {
      await this.applicationService.assertMemberOfPublicationCompany(
        Number(user.sub),
        query.publicationId,
      );
      await this.applicationNotificationService.resetUnseenCount(query.publicationId);
    }

    return this.applicationService.findForUser(Number(user.sub), query);
  }

  @Get('unread-count')
  @ApiOperation({
    summary: 'Compteur de candidatures non lues pour une publication',
    description: 'Utilisé pour le badge affiché sur PubliCards.',
  })
  @ApiResponse({ status: 200, description: 'Compteur récupéré avec succès.' })
  async getUnreadCount(@currentUser() user: JwtPayload, @Query() query: UnreadCountQueryDto) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    await this.applicationService.assertMemberOfPublicationCompany(
      Number(user.sub),
      query.publicationId,
    );
    const count = await this.applicationNotificationService.getUnseenCount(query.publicationId);
    return { count };
  }

  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Vérifier l'éligibilité à postuler",
    description:
      'Vérifie en amont si le travailleur connecté peut postuler à une offre (statut KYC, offre active, non-doublon).',
  })
  @ApiParam({ name: 'publicationId', description: 'ID de la publication', type: Number })
  @ApiResponse({
    status: 200,
    description: "Résultat de la vérification d'éligibilité.",
    type: CheckEligibilityResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Utilisateur non authentifié.' })
  @ApiResponse({ status: 404, description: 'Offre ou profil travailleur non trouvé.' })
  @Roles(UserRole.WORKER)
  @Get('check/:publicationId')
  async checkEligibility(
    @currentUser() user: JwtPayload,
    @Param('publicationId', ParseIntPipe) publicationId: number,
  ) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.applicationService.checkEligibility(Number(user.sub), publicationId);
  }

  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Postuler à une offre',
    description:
      "Permet au travailleur connecté de postuler à une offre d'emploi avec un message optionnel.",
  })
  @ApiResponse({ status: 201, description: 'Candidature enregistrée avec succès.' })
  @ApiResponse({ status: 400, description: 'Offre expirée ou requête invalide.' })
  @ApiResponse({
    status: 403,
    description: 'KYC requis incomplet ou non validé (renvoie code et missingDocuments: string[]).',
  })
  @ApiResponse({ status: 404, description: 'Offre ou profil travailleur non trouvé.' })
  @ApiResponse({ status: 409, description: 'Candidature déjà existante pour cette offre.' })
  @Roles(UserRole.WORKER)
  @Post('apply')
  async apply(@currentUser() user: JwtPayload, @Body() dto: ApplyDto) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.applicationService.apply(Number(user.sub), dto);
  }

  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mes candidatures',
    description:
      'Récupère la liste de toutes les candidatures envoyées par le travailleur connecté.',
  })
  @ApiResponse({ status: 200, description: 'Liste des candidatures récupérée avec succès.' })
  @Roles(UserRole.WORKER)
  @Get('me')
  async getMyApplications(@currentUser() user: JwtPayload) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.applicationService.getMyApplications(Number(user.sub));
  }

  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Mettre à jour le statut d'une candidature",
    description: "Permet à l'entreprise d'accepter ou de rejeter une candidature.",
  })
  @ApiParam({ name: 'id', description: 'ID de la candidature', type: Number })
  @ApiResponse({ status: 200, description: 'Statut mis à jour avec succès.' })
  @ApiResponse({ status: 403, description: 'Action non autorisée.' })
  @ApiResponse({ status: 404, description: 'Candidature non trouvée.' })
  @ApiResponse({ status: 409, description: 'Candidature déjà traitée.' })
  @Roles(UserRole.EMPLOYER)
  @Patch(':id/status')
  async updateStatus(
    @currentUser() user: JwtPayload,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateApplicationStatusDto,
  ) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.applicationService.updateStatus(Number(user.sub), id, dto.status);
  }

  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Annuler une candidature',
    description:
      "Permet au travailleur d'annuler sa propre candidature tant qu'elle est en attente.",
  })
  @ApiParam({ name: 'id', description: 'ID de la candidature à annuler', type: Number })
  @ApiResponse({ status: 200, description: 'Candidature annulée avec succès.' })
  @ApiResponse({ status: 400, description: 'Candidature déjà traitée.' })
  @ApiResponse({ status: 403, description: 'Candidature appartenant à un autre utilisateur.' })
  @ApiResponse({ status: 404, description: 'Candidature non trouvée.' })
  @Roles(UserRole.WORKER)
  @Delete(':id')
  async cancel(@currentUser() user: JwtPayload, @Param('id', ParseIntPipe) id: number) {
    if (!user?.sub) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.applicationService.cancel(Number(user.sub), id);
  }
}
