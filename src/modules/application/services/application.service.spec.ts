import { Test, TestingModule } from '@nestjs/testing';
import {
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/sequelize';
import { UniqueConstraintError } from 'sequelize';
import { ApplicationService } from './application.service';
import { Application, ApplicationStatus } from '@/modules/application/models/application.model';
import { OutboxEvent, OutboxEventType } from '@/modules/application/models/outbox-event.model';
import { Publication } from '@/modules/publication/models/publication.model';
import { WorkerDocument, WorkerDocumentType } from '@/modules/workers/models/worker-document.model';
import { CompanyMember } from '@/modules/companies/models/company-member.model';
import { WorkersService } from '@/modules/workers/services/workers.service';
import { ChatService } from '@/modules/chat/services/chat.service';
import { ApplicationErrorCode } from '@/modules/application/enums/application-error-code.enum';

describe('ApplicationService', () => {
  let service: ApplicationService;

  const mockTransaction = { id: 'tx-mock' };
  const mockSequelize = {
    transaction: jest.fn((cb: (tx: typeof mockTransaction) => Promise<unknown>) =>
      cb(mockTransaction),
    ),
  };

  const mockApplicationModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    findAll: jest.fn(),
    findByPk: jest.fn(),
    update: jest.fn(),
  };

  const mockOutboxEventModel = {
    create: jest.fn(),
  };

  const mockPublicationModel = {
    findByPk: jest.fn(),
  };

  const mockWorkerDocumentModel = {
    findOne: jest.fn(),
    findAll: jest.fn(),
  };

  const mockCompanyMemberModel = {
    findOne: jest.fn(),
    findAll: jest.fn(),
  };

  const mockWorkersService = {
    getWorkerByUserId: jest.fn(),
    getWorkerIdByUserId: jest.fn(),
  };

  const mockChatService = {
    findOrCreateConversation: jest.fn(),
    sendMessage: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApplicationService,
        { provide: getConnectionToken(), useValue: mockSequelize },
        { provide: getModelToken(Application), useValue: mockApplicationModel },
        { provide: getModelToken(OutboxEvent), useValue: mockOutboxEventModel },
        { provide: getModelToken(Publication), useValue: mockPublicationModel },
        { provide: getModelToken(WorkerDocument), useValue: mockWorkerDocumentModel },
        { provide: getModelToken(CompanyMember), useValue: mockCompanyMemberModel },
        { provide: WorkersService, useValue: mockWorkersService },
        { provide: ChatService, useValue: mockChatService },
      ],
    }).compile();

    service = module.get<ApplicationService>(ApplicationService);
    jest.clearAllMocks();
    mockSequelize.transaction.mockImplementation(
      (cb: (tx: typeof mockTransaction) => Promise<unknown>) => cb(mockTransaction),
    );
    mockApplicationModel.findAll.mockResolvedValue([]);
    mockWorkerDocumentModel.findAll.mockResolvedValue([
      { type: WorkerDocumentType.IDENTITY },
      { type: WorkerDocumentType.NIR },
      { type: WorkerDocumentType.PROOF_OF_ADDRESS },
      // { type: WorkerDocumentType.RIB },                  // Uncomment this line if RIB is also required for KYC
    ]);
  });

  it('doit être défini', () => {
    expect(service).toBeDefined();
  });

  describe('apply', () => {
    const userId = 1;
    const workerProfile = { id: 10, userId };
    const futureDate = new Date(Date.now() + 1000 * 60 * 60 * 24);
    const publication = {
      id: 5,
      companyId: 2,
      status: 'Ouverte',
      starting_date: futureDate,
      ending_date: new Date(Date.now() + 1000 * 60 * 60 * 32),
    };

    it('doit créer la candidature et outbox_event dans la même transaction avec le payload exact', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockApplicationModel.create.mockResolvedValue({
        id: 42,
        publicationId: 5,
        workerId: 10,
        status: ApplicationStatus.PENDING,
      });
      mockOutboxEventModel.create.mockResolvedValue({ id: 99 });

      const result = await service.apply(userId, { publicationId: 5 });

      expect(result).toBeDefined();
      expect(mockSequelize.transaction).toHaveBeenCalledTimes(1);
      expect(mockApplicationModel.create).toHaveBeenCalledWith(
        { publicationId: 5, workerId: 10 },
        { transaction: mockTransaction },
      );
      expect(mockOutboxEventModel.create).toHaveBeenCalledWith(
        {
          type: OutboxEventType.APPLICATION_CREATED,
          payload: { publicationId: 5, applicationId: 42 },
        },
        { transaction: mockTransaction },
      );
      expect(mockChatService.sendMessage).not.toHaveBeenCalled();
    });

    it('doit propager l’erreur si outboxEventModel.create échoue (rollback)', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockApplicationModel.create.mockResolvedValue({ id: 42 });
      mockOutboxEventModel.create.mockRejectedValue(new Error('DB outbox error'));

      await expect(service.apply(userId, { publicationId: 5 })).rejects.toThrow('DB outbox error');
      expect(mockChatService.sendMessage).not.toHaveBeenCalled();
    });

    it('doit convertir UniqueConstraintError en ConflictException ALREADY_APPLIED', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockApplicationModel.create.mockRejectedValue(new UniqueConstraintError({}));

      try {
        await service.apply(userId, { publicationId: 5 });
        fail('Devrait lever une ConflictException');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as ConflictException).getResponse()).toMatchObject({
          code: ApplicationErrorCode.ALREADY_APPLIED,
        });
      }
      expect(mockChatService.sendMessage).not.toHaveBeenCalled();
    });

    it('doit envoyer le message après le commit de la transaction', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockChatService.findOrCreateConversation.mockResolvedValue({ id: 99 });

      const callOrder: string[] = [];
      mockApplicationModel.create.mockImplementation(async () => {
        callOrder.push('createApplication');
        return { id: 1 };
      });
      mockOutboxEventModel.create.mockImplementation(async () => {
        callOrder.push('createOutboxEvent');
        return { id: 2 };
      });
      mockChatService.sendMessage.mockImplementation(async () => {
        callOrder.push('sendMessage');
        return { id: 100 };
      });

      await service.apply(userId, { publicationId: 5, message: 'Dispo demain !' });

      expect(mockChatService.findOrCreateConversation).toHaveBeenCalledWith(5, 10, 2);
      expect(mockChatService.sendMessage).toHaveBeenCalledWith(userId, 99, 'Dispo demain !');
      expect(callOrder).toEqual(['createApplication', 'createOutboxEvent', 'sendMessage']);
    });

    it('ne doit pas faire échouer apply si l’envoi du message de chat échoue', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockApplicationModel.create.mockResolvedValue({ id: 1 });
      mockOutboxEventModel.create.mockResolvedValue({ id: 2 });
      mockChatService.findOrCreateConversation.mockRejectedValue(new Error('Chat unavailable'));

      const result = await service.apply(userId, { publicationId: 5, message: 'Dispo demain !' });

      expect(result).toEqual({ id: 1 });
    });

    it('doit lever BadRequestException avec code MESSAGE_TOO_LONG si le message dépasse 150 caractères', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);

      const longMessage = 'a'.repeat(151);

      try {
        await service.apply(userId, { publicationId: 5, message: longMessage });
        fail('Devrait lever une exception');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          code: ApplicationErrorCode.MESSAGE_TOO_LONG,
        });
      }
      expect(mockChatService.sendMessage).not.toHaveBeenCalled();
      expect(mockApplicationModel.create).not.toHaveBeenCalled();
    });

    it('doit propager NotFoundException si le worker n’existe pas', async () => {
      mockWorkersService.getWorkerByUserId.mockRejectedValue(
        new NotFoundException('Profil Worker introuvable'),
      );

      await expect(service.apply(userId, { publicationId: 5 })).rejects.toThrow(NotFoundException);
    });

    it('doit lever NotFoundException si la publication n’existe pas', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(null);

      await expect(service.apply(userId, { publicationId: 5 })).rejects.toThrow(NotFoundException);
    });

    it('doit lever BadRequestException avec code OFFER_EXPIRED si la mission a déjà commencé', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue({
        id: 5,
        status: 'Ouverte',
        starting_date: new Date(Date.now() - 1000 * 60 * 60 * 3),
        ending_date: futureDate,
      });

      try {
        await service.apply(userId, { publicationId: 5 });
        fail('Devrait lever une exception');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          code: ApplicationErrorCode.OFFER_EXPIRED,
        });
      }
    });

    it('doit lever BadRequestException avec code OFFER_EXPIRED si la publication a expiré', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue({
        id: 5,
        status: 'Ouverte',
        ending_date: new Date(Date.now() - 1000 * 60),
      });

      try {
        await service.apply(userId, { publicationId: 5 });
        fail('Devrait lever une exception');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          code: ApplicationErrorCode.OFFER_EXPIRED,
        });
      }
    });

    it('doit lever BadRequestException si la publication est fermée avant sa date de fin', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue({
        id: 5,
        status: 'Fermée',
        ending_date: futureDate,
      });

      try {
        await service.apply(userId, { publicationId: 5 });
        fail('Devrait lever une exception');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(BadRequestException);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          code: ApplicationErrorCode.OFFER_EXPIRED,
        });
      }
    });

    it('doit lever ConflictException si déjà postulé', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue({ id: 9 });

      await expect(service.apply(userId, { publicationId: 5 })).rejects.toThrow(ConflictException);
    });

    it('doit lever ForbiddenException avec liste des documents manquants si KYC incomplet', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      // Only IDENTITY is verified; NIR, PROOF_OF_ADDRESS, and RIB are missing
      mockWorkerDocumentModel.findAll.mockResolvedValue([{ type: WorkerDocumentType.IDENTITY }]);

      try {
        await service.apply(userId, { publicationId: 5 });
        fail('Devrait lever une ForbiddenException');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(ForbiddenException);
        const response = (err as ForbiddenException).getResponse() as Record<string, unknown>;
        expect(response).toMatchObject({
          code: ApplicationErrorCode.KYC_REQUIRED,
          missingDocuments: [
            WorkerDocumentType.NIR,
            WorkerDocumentType.PROOF_OF_ADDRESS,
            // WorkerDocumentType.RIB,           // Uncomment this line if RIB is also required for KYC
          ],
        });
      }
    });
  });

  describe('checkEligibility', () => {
    const userId = 1;
    const publicationId = 5;
    const workerProfile = { id: 10, userId };
    const publication = {
      id: 5,
      status: 'Ouverte',
      starting_date: new Date(Date.now() + 1000 * 60 * 60 * 24),
      ending_date: null,
    };

    it('doit retourner canApply: true si tout est valide', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockWorkerDocumentModel.findAll.mockResolvedValue([
        { type: WorkerDocumentType.IDENTITY },
        { type: WorkerDocumentType.NIR },
        { type: WorkerDocumentType.PROOF_OF_ADDRESS },
        // { type: WorkerDocumentType.RIB },              // Uncomment this line if RIB is also required for KYC
      ]);

      const result = await service.checkEligibility(userId, publicationId);
      expect(result).toEqual({ canApply: true, completionPercentage: 100 });
    });

    it('doit propager NotFoundException si profil worker introuvable', async () => {
      mockWorkersService.getWorkerByUserId.mockRejectedValue(
        new NotFoundException('Profil Worker introuvable'),
      );

      await expect(service.checkEligibility(userId, publicationId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('doit lever NotFoundException si publication introuvable', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(null);

      await expect(service.checkEligibility(userId, publicationId)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('doit retourner canApply: false avec OFFER_EXPIRED si la mission a déjà commencé', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue({
        id: 5,
        status: 'Ouverte',
        starting_date: new Date(Date.now() - 1000 * 60 * 60 * 3),
        ending_date: new Date(Date.now() + 1000 * 60 * 60 * 5),
      });

      const result = await service.checkEligibility(userId, publicationId);
      expect(result).toMatchObject({
        canApply: false,
        reason: ApplicationErrorCode.OFFER_EXPIRED,
      });
    });

    it('doit retourner canApply: false avec OFFER_EXPIRED si offre expirée', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue({
        id: 5,
        status: 'Ouverte',
        ending_date: new Date(Date.now() - 1000 * 60),
      });

      const result = await service.checkEligibility(userId, publicationId);
      expect(result).toMatchObject({
        canApply: false,
        reason: ApplicationErrorCode.OFFER_EXPIRED,
      });
    });

    it('doit retourner canApply: false avec OFFER_EXPIRED si offre fermée', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue({
        id: 5,
        status: 'Fermée',
        ending_date: null,
      });

      const result = await service.checkEligibility(userId, publicationId);
      expect(result).toMatchObject({
        canApply: false,
        reason: ApplicationErrorCode.OFFER_EXPIRED,
      });
    });

    it('doit retourner canApply: false avec ALREADY_APPLIED si déjà postulé', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue({ id: 99 });

      const result = await service.checkEligibility(userId, publicationId);
      expect(result).toMatchObject({
        canApply: false,
        reason: ApplicationErrorCode.ALREADY_APPLIED,
      });
    });

    it('doit retourner canApply: false avec KYC_REQUIRED et missingDocuments si KYC incomplet', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue(workerProfile);
      mockPublicationModel.findByPk.mockResolvedValue(publication);
      mockApplicationModel.findOne.mockResolvedValue(null);
      mockWorkerDocumentModel.findAll.mockResolvedValue([{ type: WorkerDocumentType.IDENTITY }]);

      const result = await service.checkEligibility(userId, publicationId);
      expect(result).toMatchObject({
        canApply: false,
        reason: ApplicationErrorCode.KYC_REQUIRED,
        missingDocuments: [
          WorkerDocumentType.NIR,
          WorkerDocumentType.PROOF_OF_ADDRESS,
          // WorkerDocumentType.RIB,                // Uncomment this line if RIB is also required for KYC
        ],
        completionPercentage: 33,
      });
    });
  });

  describe('getMyApplications', () => {
    it('doit lister les candidatures du profil worker', async () => {
      mockWorkersService.getWorkerByUserId.mockResolvedValue({ id: 10 });
      mockApplicationModel.findAll.mockResolvedValue([{ id: 1, publicationId: 5 }]);

      const result = await service.getMyApplications(1);

      expect(result).toHaveLength(1);
      expect(mockApplicationModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workerId: 10 },
        }),
      );
    });
  });

  describe('updateStatus', () => {
    it('doit mettre à jour le statut et respondedAt de manière atomique si Pending', async () => {
      const mockApp = {
        id: 1,
        status: ApplicationStatus.PENDING,
        respondedAt: null as Date | null,
        publication: { companyId: 2, createdByUserId: 999 },
      };
      mockApplicationModel.findByPk.mockResolvedValue(mockApp);
      mockCompanyMemberModel.findOne.mockResolvedValue({ id: 10, companyId: 2, userId: 1 });
      mockApplicationModel.update.mockResolvedValue([1]);

      const res = await service.updateStatus(1, 1, ApplicationStatus.ACCEPTED);

      expect(mockApplicationModel.update).toHaveBeenCalledWith(
        { status: ApplicationStatus.ACCEPTED, respondedAt: expect.any(Date) },
        { where: { id: 1, status: ApplicationStatus.PENDING } },
      );
      expect(res.status).toBe(ApplicationStatus.ACCEPTED);
      expect(res.respondedAt).toBeInstanceOf(Date);
    });

    it('doit lever ConflictException (409) si la candidature n’est plus Pending', async () => {
      const mockApp = {
        id: 1,
        status: ApplicationStatus.ACCEPTED,
        publication: { companyId: 2, createdByUserId: 999 },
      };
      mockApplicationModel.findByPk.mockResolvedValue(mockApp);
      mockCompanyMemberModel.findOne.mockResolvedValue({ id: 10, companyId: 2, userId: 1 });
      mockApplicationModel.update.mockResolvedValue([0]);

      await expect(service.updateStatus(1, 1, ApplicationStatus.REJECTED)).rejects.toThrow(
        ConflictException,
      );
    });

    it('doit lever ForbiddenException si l’utilisateur n’est pas membre de l’entreprise (même s’il a créé l’offre)', async () => {
      const mockApp = {
        id: 1,
        publication: { companyId: 2, createdByUserId: 1 },
      };
      mockApplicationModel.findByPk.mockResolvedValue(mockApp);
      mockCompanyMemberModel.findOne.mockResolvedValue(null);

      await expect(service.updateStatus(1, 1, ApplicationStatus.ACCEPTED)).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockApplicationModel.update).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('doit supprimer la candidature si en attente et travailleur propriétaire', async () => {
      const mockApp = {
        id: 1,
        workerId: 10,
        status: ApplicationStatus.PENDING,
        destroy: jest.fn().mockResolvedValue(true),
      };
      mockWorkersService.getWorkerByUserId.mockResolvedValue({ id: 10 });
      mockApplicationModel.findByPk.mockResolvedValue(mockApp);

      const res = await service.cancel(1, 1);

      expect(mockApp.destroy).toHaveBeenCalled();
      expect(res).toEqual({ message: 'Candidature annulée avec succès' });
    });

    it('doit lever BadRequestException si la candidature n’est plus en attente', async () => {
      const mockApp = {
        id: 1,
        workerId: 10,
        status: ApplicationStatus.ACCEPTED,
      };
      mockWorkersService.getWorkerByUserId.mockResolvedValue({ id: 10 });
      mockApplicationModel.findByPk.mockResolvedValue(mockApp);

      await expect(service.cancel(1, 1)).rejects.toThrow(BadRequestException);
    });
  });

  describe('assertMemberOfPublicationCompany', () => {
    it('throws NotFoundException when the publication does not exist', async () => {
      mockPublicationModel.findByPk.mockResolvedValue(null);

      await expect(service.assertMemberOfPublicationCompany(1, 10)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when the user is not a member of the owning company', async () => {
      mockPublicationModel.findByPk.mockResolvedValue({ id: 10, companyId: 5 });
      mockCompanyMemberModel.findOne.mockResolvedValue(null);

      await expect(service.assertMemberOfPublicationCompany(1, 10)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('returns the companyId when the user is a member', async () => {
      mockPublicationModel.findByPk.mockResolvedValue({ id: 10, companyId: 5 });
      mockCompanyMemberModel.findOne.mockResolvedValue({ id: 1, userId: 1, companyId: 5 });

      await expect(service.assertMemberOfPublicationCompany(1, 10)).resolves.toBe(5);
    });
  });

  describe('findForUser', () => {
    it('filters by the single authorized company when publicationId is given', async () => {
      mockPublicationModel.findByPk.mockResolvedValue({ id: 10, companyId: 5 });
      mockCompanyMemberModel.findOne.mockResolvedValue({ id: 1, userId: 1, companyId: 5 });

      await service.findForUser(1, { publicationId: 10, status: ApplicationStatus.PENDING });

      expect(mockApplicationModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: ApplicationStatus.PENDING },
          include: expect.arrayContaining([
            expect.objectContaining({ where: { companyId: [5], id: 10 } }),
          ]),
        }),
      );
    });

    it('rejects when publicationId is given but the user has no access', async () => {
      mockPublicationModel.findByPk.mockResolvedValue({ id: 10, companyId: 5 });
      mockCompanyMemberModel.findOne.mockResolvedValue(null);

      await expect(service.findForUser(1, { publicationId: 10 })).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockApplicationModel.findAll).not.toHaveBeenCalled();
    });

    it('falls back to every company the user belongs to when no publicationId is given', async () => {
      mockCompanyMemberModel.findAll.mockResolvedValue([{ companyId: 5 }, { companyId: 7 }]);

      await service.findForUser(1, {});

      expect(mockApplicationModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.arrayContaining([
            expect.objectContaining({ where: { companyId: [5, 7] } }),
          ]),
        }),
      );
    });
  });
});
