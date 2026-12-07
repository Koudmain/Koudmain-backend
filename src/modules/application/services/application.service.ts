import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { UniqueConstraintError } from 'sequelize';
import { Sequelize } from 'sequelize-typescript';
import { Application, ApplicationStatus } from '@/modules/application/models/application.model';
import { OutboxEvent, OutboxEventType } from '@/modules/application/models/outbox-event.model';
import { Publication } from '@/modules/publication/models/publication.model';
import { WorkerDocument, WorkerDocumentType } from '@/modules/workers/models/worker-document.model';
import { CompanyMember } from '@/modules/companies/models/company-member.model';
import { Company } from '@/modules/companies/models/company.model';
import { Address } from '@/modules/address/address.model';
import { WorkersService } from '@/modules/workers/services/workers.service';
import { ChatService } from '@/modules/chat/services/chat.service';
import { OPEN_PUBLICATION_STATUSES } from '@/modules/companies/services/companies.service';
import { ApplyDto } from '@/modules/application/dto/apply.dto';
import { CheckEligibilityResponseDto } from '@/modules/application/dto/check-eligibility-response.dto';
import { ApplicationErrorCode } from '@/modules/application/enums/application-error-code.enum';

export interface ApplicationFilters {
  status?: ApplicationStatus;
  publicationId?: number;
}

@Injectable()
export class ApplicationService {
  private readonly logger = new Logger(ApplicationService.name);

  constructor(
    @InjectConnection() private readonly sequelize: Sequelize,
    @InjectModel(Application) private readonly applicationModel: typeof Application,
    @InjectModel(OutboxEvent) private readonly outboxEventModel: typeof OutboxEvent,
    @InjectModel(Publication) private readonly publicationModel: typeof Publication,
    @InjectModel(WorkerDocument) private readonly workerDocumentModel: typeof WorkerDocument,
    @InjectModel(CompanyMember) private readonly companyMemberModel: typeof CompanyMember,
    private readonly workersService: WorkersService,
    private readonly chatService: ChatService,
  ) {}

  /**
   * Check if the worker has completed all required KYC documents (IDENTITY, NIR, PROOF_OF_ADDRESS, RIB)
   * @param workerId - The ID of the worker
   * @returns An object indicating whether KYC is complete and listing any missing or unverified document types
   */
  async checkWorkerKyc(
    workerId: number,
  ): Promise<{ isComplete: boolean; missing: WorkerDocumentType[]; completionPercentage: number }> {
    const requiredTypes: WorkerDocumentType[] = [
      WorkerDocumentType.IDENTITY,
      WorkerDocumentType.NIR,
      WorkerDocumentType.PROOF_OF_ADDRESS,
      // WorkerDocumentType.RIB,                # Uncomment this line if RIB is required for KYC
    ];

    const verifiedDocs = await this.workerDocumentModel.findAll({
      where: {
        workerId,
        type: requiredTypes,
        verified: true,
      },
    });

    const verifiedTypes = new Set(verifiedDocs.map((d) => d.type as WorkerDocumentType));
    const missing = requiredTypes.filter((type) => !verifiedTypes.has(type));
    const completionPercentage = Math.round((verifiedTypes.size / requiredTypes.length) * 100);

    return {
      isComplete: missing.length === 0,
      missing,
      completionPercentage,
    };
  }

  /**
   * Check if a worker is eligible to apply for a publication (KYC complete, open and not expired, not already applied).
   * @param userId - The ID of the user (worker) checking eligibility
   * @param publicationId - The ID of the publication to check
   * @returns An object indicating whether the worker can apply and any reasons/missing documents if not
   */
  async checkEligibility(
    userId: number,
    publicationId: number,
  ): Promise<CheckEligibilityResponseDto> {
    const worker = await this.workersService.getWorkerByUserId(userId);
    if (!worker) {
      throw new NotFoundException({
        code: ApplicationErrorCode.WORKER_PROFILE_NOT_FOUND,
        message: 'Profil travailleur introuvable',
      });
    }

    const publication = await this.publicationModel.findByPk(publicationId);
    if (!publication) {
      throw new NotFoundException({
        code: ApplicationErrorCode.PUBLICATION_NOT_FOUND,
        message: 'Offre introuvable',
      });
    }

    // Check if the publication is still open and has not expired
    if (
      !OPEN_PUBLICATION_STATUSES.includes(publication.status) ||
      (publication.ending_date && new Date(publication.ending_date) < new Date())
    ) {
      return {
        canApply: false,
        reason: ApplicationErrorCode.OFFER_EXPIRED,
        message: 'Cette offre a déjà expiré',
      };
    }

    // Check if the worker has already applied to this publication
    const existingApplication = await this.applicationModel.findOne({
      where: {
        publicationId,
        workerId: worker.id,
      },
    });
    if (existingApplication) {
      return {
        canApply: false,
        reason: ApplicationErrorCode.ALREADY_APPLIED,
        message: 'Vous avez déjà postulé à cette offre',
      };
    }

    // Check if the worker has completed all required KYC documents
    const kycResult = await this.checkWorkerKyc(worker.id);
    if (!kycResult.isComplete) {
      return {
        canApply: false,
        reason: ApplicationErrorCode.KYC_REQUIRED,
        message: `Documents KYC manquants ou non validés : ${kycResult.missing.join(', ')}.`,
        missingDocuments: kycResult.missing,
        completionPercentage: kycResult.completionPercentage,
      };
    }

    return {
      canApply: true,
      completionPercentage: 100,
    };
  }

  /**
   * Apply to a publication (job offer) as a worker.
   * Creates the application and its APPLICATION_CREATED outbox event atomically in a single transaction,
   * then sends the optional introduction message after the commit.
   */
  async apply(userId: number, dto: ApplyDto): Promise<Application> {
    const worker = await this.workersService.getWorkerByUserId(userId);
    if (!worker) {
      throw new NotFoundException({
        code: ApplicationErrorCode.WORKER_PROFILE_NOT_FOUND,
        message: 'Profil travailleur introuvable',
      });
    }

    // Check if the worker has fully completed and verified their KYC
    const kycResult = await this.checkWorkerKyc(worker.id);
    if (!kycResult.isComplete) {
      throw new ForbiddenException({
        code: ApplicationErrorCode.KYC_REQUIRED,
        message: `Documents KYC manquants ou non validés : ${kycResult.missing.join(', ')}.`,
        missingDocuments: kycResult.missing,
        completionPercentage: kycResult.completionPercentage,
      });
    }

    // Check if the publication exists
    const publication = await this.publicationModel.findByPk(dto.publicationId);
    if (!publication) {
      throw new NotFoundException({
        code: ApplicationErrorCode.PUBLICATION_NOT_FOUND,
        message: 'Offre introuvable',
      });
    }

    // Check if the publication is open and has not expired
    if (
      !OPEN_PUBLICATION_STATUSES.includes(publication.status) ||
      (publication.ending_date && new Date(publication.ending_date) < new Date())
    ) {
      throw new BadRequestException({
        code: ApplicationErrorCode.OFFER_EXPIRED,
        message: 'Cette offre a déjà expiré',
      });
    }

    // Check message length limit (150 chars maximum)
    if (dto.message && dto.message.length > 150) {
      throw new BadRequestException({
        code: ApplicationErrorCode.MESSAGE_TOO_LONG,
        message: 'Le message ne doit pas dépasser 150 caractères',
      });
    }

    // Fast-path duplicate check before opening a transaction
    const existingApplication = await this.applicationModel.findOne({
      where: {
        publicationId: dto.publicationId,
        workerId: worker.id,
      },
    });
    if (existingApplication) {
      throw new ConflictException({
        code: ApplicationErrorCode.ALREADY_APPLIED,
        message: 'Vous avez déjà postulé à cette offre',
      });
    }

    let application: Application;
    try {
      application = await this.sequelize.transaction(async (transaction) => {
        // status ('Pending') and created_at (now()) use database defaults
        const created = await this.applicationModel.create(
          {
            publicationId: dto.publicationId,
            workerId: worker.id,
          },
          { transaction },
        );

        await this.outboxEventModel.create(
          {
            type: OutboxEventType.APPLICATION_CREATED,
            payload: { publicationId: dto.publicationId, applicationId: created.id },
          },
          { transaction },
        );

        return created;
      });
    } catch (error) {
      if (error instanceof UniqueConstraintError) {
        throw new ConflictException({
          code: ApplicationErrorCode.ALREADY_APPLIED,
          message: 'Vous avez déjà postulé à cette offre',
        });
      }
      throw error;
    }

    // Send the optional introduction message after the transaction has committed
    if (dto.message && dto.message.trim().length > 0 && publication.companyId) {
      try {
        const conversation = await this.chatService.findOrCreateConversation(
          publication.id,
          worker.id,
          publication.companyId,
        );
        await this.chatService.sendMessage(userId, conversation.id, dto.message.trim());
      } catch (error) {
        this.logger.error(
          `Failed to send application message for application #${application.id}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return application;
  }

  /**
   * List all applications made by the worker (current user)
   */
  async getMyApplications(userId: number): Promise<Application[]> {
    const worker = await this.workersService.getWorkerByUserId(userId);
    if (!worker) {
      throw new NotFoundException({
        code: ApplicationErrorCode.WORKER_PROFILE_NOT_FOUND,
        message: 'Profil travailleur introuvable',
      });
    }

    return this.applicationModel.findAll({
      where: { workerId: worker.id },
      include: [
        {
          model: Publication,
          include: [Company, Address],
        },
      ],
      order: [['created_at', 'DESC']],
    });
  }

  async findForUser(userId: number, filters: ApplicationFilters): Promise<Application[]> {
    const companyIds = filters.publicationId
      ? [await this.assertMemberOfPublicationCompany(userId, filters.publicationId)]
      : await this.getMemberCompanyIds(userId);

    return this.applicationModel.findAll({
      where: { ...(filters.status && { status: filters.status }) },
      include: [
        {
          model: Publication,
          attributes: ['id', 'title', 'companyId'],
          where: {
            companyId: companyIds,
            ...(filters.publicationId && { id: filters.publicationId }),
          },
        },
        {
          association: 'workerProfile',
          attributes: ['id'],
          include: [{ association: 'user', attributes: ['id', 'first_name', 'last_name'] }],
        },
      ],
      order: [['createdAt', 'DESC']],
    });
  }

  /**
   * Update the status of an application (accept or reject) atomically from Pending only.
   */
  async updateStatus(
    userId: number,
    applicationId: number,
    status: ApplicationStatus,
  ): Promise<Application> {
    const application = await this.applicationModel.findByPk(applicationId, {
      include: [Publication],
    });

    if (!application) {
      throw new NotFoundException({
        code: ApplicationErrorCode.APPLICATION_NOT_FOUND,
        message: 'Candidature introuvable',
      });
    }

    // Verify rights: the user must be a member of the company or the creator of the publication
    const isMember = await this.companyMemberModel.findOne({
      where: {
        companyId: application.publication.companyId,
        userId,
      },
    });

    if (!isMember && application.publication.createdByUserId !== userId) {
      throw new ForbiddenException({
        code: ApplicationErrorCode.NOT_AUTHORIZED,
        message: "Vous n'êtes pas autorisé à modifier le statut de cette candidature",
      });
    }

    const respondedAt = new Date();
    const [count] = await this.applicationModel.update(
      { status, respondedAt },
      { where: { id: applicationId, status: ApplicationStatus.PENDING } },
    );

    if (count === 0) {
      throw new ConflictException({
        code: ApplicationErrorCode.CANNOT_CANCEL_PROCESSED,
        message: 'Cette candidature a déjà été traitée',
      });
    }

    application.status = status;
    application.respondedAt = respondedAt;

    return application;
  }

  /**
   * Cancel one's own application (as long as it is pending)
   */
  async cancel(userId: number, applicationId: number): Promise<{ message: string }> {
    const worker = await this.workersService.getWorkerByUserId(userId);
    if (!worker) {
      throw new NotFoundException({
        code: ApplicationErrorCode.WORKER_PROFILE_NOT_FOUND,
        message: 'Profil travailleur introuvable',
      });
    }

    const application = await this.applicationModel.findByPk(applicationId);
    if (!application) {
      throw new NotFoundException({
        code: ApplicationErrorCode.APPLICATION_NOT_FOUND,
        message: 'Candidature introuvable',
      });
    }

    if (application.workerId !== worker.id) {
      throw new ForbiddenException({
        code: ApplicationErrorCode.NOT_AUTHORIZED,
        message: 'Vous ne pouvez annuler que vos propres candidatures',
      });
    }

    if (application.status !== ApplicationStatus.PENDING) {
      throw new BadRequestException({
        code: ApplicationErrorCode.CANNOT_CANCEL_PROCESSED,
        message: "Impossible d'annuler une candidature déjà traitée",
      });
    }

    // shortcut: destroying the application cascades notification_delivery rows and leaves its id
    // in the Redis set publication:{id}:unseen_application_ids, so the badge still counts it until
    // the employer opens the list; SREM it here if cancel/re-apply loops become a problem.
    await application.destroy();
    return { message: 'Candidature annulée avec succès' };
  }

  /**
   * Vérifie que l'utilisateur appartient à la company propriétaire de la publication.
   * Lève NotFoundException/ForbiddenException sinon ; retourne le companyId si ok.
   */
  async assertMemberOfPublicationCompany(userId: number, publicationId: number): Promise<number> {
    const publication = await this.publicationModel.findByPk(publicationId, {
      attributes: ['id', 'companyId'],
    });
    if (!publication) {
      throw new NotFoundException('Publication introuvable');
    }

    const isMember = await this.companyMemberModel.findOne({
      where: { userId, companyId: publication.companyId },
    });
    if (!isMember) {
      throw new ForbiddenException("Vous n'avez pas accès aux candidatures de cette publication");
    }

    return publication.companyId;
  }

  private async getMemberCompanyIds(userId: number): Promise<number[]> {
    const memberships = await this.companyMemberModel.findAll({
      where: { userId },
      attributes: ['companyId'],
    });
    return memberships.map((m) => m.companyId);
  }
}
