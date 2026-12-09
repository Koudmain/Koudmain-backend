import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ApplicationController } from './application.controller';
import { ApplicationService } from '@/modules/application/services/application.service';
import { ApplicationNotificationService } from '@/modules/notification/application/application-notification.service';
import { ApplicationStatus } from '@/modules/application/models/application.model';
import type { JwtPayload } from '@/decorators/current-user.decorator';

describe('ApplicationController', () => {
  let controller: ApplicationController;
  let mockApplicationService: {
    findForUser: jest.Mock;
    assertMemberOfPublicationCompany: jest.Mock;
    checkEligibility: jest.Mock;
    apply: jest.Mock;
    getMyApplications: jest.Mock;
    updateStatus: jest.Mock;
    cancel: jest.Mock;
  };
  let mockApplicationNotificationService: {
    resetUnseenCount: jest.Mock;
    getUnseenCount: jest.Mock;
  };

  beforeEach(async () => {
    mockApplicationService = {
      findForUser: jest.fn().mockResolvedValue([{ id: 1 }]),
      assertMemberOfPublicationCompany: jest.fn().mockResolvedValue(5),
      checkEligibility: jest.fn(),
      apply: jest.fn(),
      getMyApplications: jest.fn(),
      updateStatus: jest.fn(),
      cancel: jest.fn(),
    };
    mockApplicationNotificationService = {
      resetUnseenCount: jest.fn().mockResolvedValue(undefined),
      getUnseenCount: jest.fn().mockResolvedValue(3),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      controllers: [ApplicationController],
      providers: [
        { provide: ApplicationService, useValue: mockApplicationService },
        { provide: ApplicationNotificationService, useValue: mockApplicationNotificationService },
      ],
    }).compile();

    controller = moduleRef.get<ApplicationController>(ApplicationController);
  });

  afterEach(() => jest.clearAllMocks());

  it('doit être défini', () => {
    expect(controller).toBeDefined();
  });

  describe('get', () => {
    it('returns the applications without resetting the counter when no publicationId is given', async () => {
      const result = await controller.get({ sub: 1 }, {});

      expect(result).toEqual([{ id: 1 }]);
      expect(mockApplicationService.findForUser).toHaveBeenCalledWith(1, {});
      expect(mockApplicationNotificationService.resetUnseenCount).not.toHaveBeenCalled();
    });

    it('checks membership, then resets the counter BEFORE reading the list', async () => {
      const calls: string[] = [];
      mockApplicationService.assertMemberOfPublicationCompany.mockImplementation(async () =>
        calls.push('assert'),
      );
      mockApplicationNotificationService.resetUnseenCount.mockImplementation(async () =>
        calls.push('reset'),
      );
      mockApplicationService.findForUser.mockImplementation(async () => calls.push('find'));

      await controller.get({ sub: 1 }, { publicationId: 10 });

      expect(mockApplicationService.assertMemberOfPublicationCompany).toHaveBeenCalledWith(1, 10);
      expect(mockApplicationNotificationService.resetUnseenCount).toHaveBeenCalledWith(10);
      expect(calls).toEqual(['assert', 'reset', 'find']);
    });

    it('also resets the counter when listing the Pending applications of the publication', async () => {
      await controller.get({ sub: 1 }, { publicationId: 10, status: ApplicationStatus.PENDING });

      expect(mockApplicationNotificationService.resetUnseenCount).toHaveBeenCalledWith(10);
    });

    it.each([ApplicationStatus.ACCEPTED, ApplicationStatus.REJECTED])(
      'does not reset the counter when listing %s applications',
      async (status) => {
        await controller.get({ sub: 1 }, { publicationId: 10, status });

        expect(mockApplicationNotificationService.resetUnseenCount).not.toHaveBeenCalled();
        expect(mockApplicationService.findForUser).toHaveBeenCalledWith(1, {
          publicationId: 10,
          status,
        });
      },
    );

    it('does not reset the counter when the user is not a member of the company', async () => {
      mockApplicationService.assertMemberOfPublicationCompany.mockRejectedValue(new Error('403'));

      await expect(controller.get({ sub: 1 }, { publicationId: 10 })).rejects.toThrow('403');
      expect(mockApplicationNotificationService.resetUnseenCount).not.toHaveBeenCalled();
    });

    it('doit lever UnauthorizedException si user est absent', async () => {
      await expect(controller.get(undefined as unknown as JwtPayload, {})).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('getUnreadCount', () => {
    it('checks authorization then returns the unseen count', async () => {
      const result = await controller.getUnreadCount({ sub: 1 }, { publicationId: 10 });

      expect(mockApplicationService.assertMemberOfPublicationCompany).toHaveBeenCalledWith(1, 10);
      expect(mockApplicationNotificationService.getUnseenCount).toHaveBeenCalledWith(10);
      expect(result).toEqual({ count: 3 });
    });

    it('doit lever UnauthorizedException si user est absent', async () => {
      await expect(
        controller.getUnreadCount(undefined as unknown as JwtPayload, { publicationId: 10 }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('checkEligibility', () => {
    it('doit appeler ApplicationService.checkEligibility avec sub et publicationId', async () => {
      const mockResult = { canApply: true };
      mockApplicationService.checkEligibility.mockResolvedValue(mockResult);

      const res = await controller.checkEligibility({ sub: 42 }, 10);

      expect(mockApplicationService.checkEligibility).toHaveBeenCalledWith(42, 10);
      expect(res).toBe(mockResult);
    });

    it('doit lever UnauthorizedException si user est absent', async () => {
      await expect(
        controller.checkEligibility(undefined as unknown as JwtPayload, 10),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('apply', () => {
    it('doit appeler ApplicationService.apply avec sub', async () => {
      const mockResult = { id: 1 };
      mockApplicationService.apply.mockResolvedValue(mockResult);

      const res = await controller.apply({ sub: 42 }, { publicationId: 10, message: 'Salut' });

      expect(mockApplicationService.apply).toHaveBeenCalledWith(42, {
        publicationId: 10,
        message: 'Salut',
      });
      expect(res).toBe(mockResult);
    });

    it('doit lever UnauthorizedException si user est absent', async () => {
      await expect(
        controller.apply(undefined as unknown as JwtPayload, { publicationId: 10 }),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('getMyApplications', () => {
    it('doit appeler ApplicationService.getMyApplications', async () => {
      mockApplicationService.getMyApplications.mockResolvedValue([]);

      const res = await controller.getMyApplications({ sub: 42 });

      expect(mockApplicationService.getMyApplications).toHaveBeenCalledWith(42);
      expect(res).toEqual([]);
    });
  });

  describe('updateStatus', () => {
    it('doit appeler ApplicationService.updateStatus', async () => {
      const mockResult = { id: 1, status: ApplicationStatus.ACCEPTED };
      mockApplicationService.updateStatus.mockResolvedValue(mockResult);

      const res = await controller.updateStatus({ sub: 42 }, 1, {
        status: ApplicationStatus.ACCEPTED,
      });

      expect(mockApplicationService.updateStatus).toHaveBeenCalledWith(
        42,
        1,
        ApplicationStatus.ACCEPTED,
      );
      expect(res).toBe(mockResult);
    });
  });

  describe('cancel', () => {
    it('doit appeler ApplicationService.cancel', async () => {
      mockApplicationService.cancel.mockResolvedValue({ message: 'OK' });

      const res = await controller.cancel({ sub: 42 }, 1);

      expect(mockApplicationService.cancel).toHaveBeenCalledWith(42, 1);
      expect(res).toEqual({ message: 'OK' });
    });
  });
});
