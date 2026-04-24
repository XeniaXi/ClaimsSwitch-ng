import prisma from '../../config/database';
import { generateSettlementNo, generateTransferRef } from '../../utils/generators';
import env from '../../config/env';
import { dispatchWebhook } from '../webhooks/webhook.service';

export const processSettlement = async (claimId: string): Promise<void> => {
  const claim = await prisma.claim.findUnique({
    where: { id: claimId },
    include: { hospital: true },
  });

  if (!claim || !['APPROVED', 'PARTIALLY_APPROVED'].includes(claim.status)) return;
  if (!claim.amountApproved || claim.amountApproved <= 0) return;

  // Avoid double settlement
  const existing = await prisma.settlement.findUnique({ where: { claimId } });
  if (existing) return;

  const settlement = await prisma.settlement.create({
    data: {
      settlementNo: generateSettlementNo(),
      claimId,
      tenantId: claim.tenantId,
      hospitalId: claim.hospitalId,
      amount: claim.amountApproved,
      status: 'QUEUED',
      bankName: claim.hospital.bankName,
      accountNo: claim.hospital.accountNo,
      accountName: claim.hospital.accountName,
      isSandbox: claim.isSandbox,
    },
  });

  // Simulate async bank transfer
  if (env.SETTLEMENT_SIMULATION) {
    setTimeout(async () => {
      try {
        const transferRef = generateTransferRef();
        await prisma.settlement.update({
          where: { id: settlement.id },
          data: { status: 'PROCESSING', transferRef },
        });

        // Simulate transfer completion after another short delay
        setTimeout(async () => {
          // 10% failure rate in sandbox
          if (settlement.isSandbox && Math.random() < 0.10) {
            throw new Error('Simulated bank transfer failure (Sandbox)');
          }

          const completed = await prisma.settlement.update({
            where: { id: settlement.id },
            data: { status: 'COMPLETED', processedAt: new Date() },
          });

          await prisma.claim.update({
            where: { id: claimId },
            data: { status: 'SETTLED', amountPaid: claim.amountApproved, settledAt: new Date() },
          });

          dispatchWebhook(claim.tenantId, 'settlement.completed', {
            settlementNo: completed.settlementNo,
            claimNo: claim.claimNo,
            amount: completed.amount,
            transferRef: completed.transferRef
          }).catch(console.error);

        }, env.SETTLEMENT_DELAY_MS / 2);
      } catch (err) {
        const failed = await prisma.settlement.update({
          where: { id: settlement.id },
          data: { status: 'FAILED', failedAt: new Date(), failureReason: String(err) },
        });

        dispatchWebhook(claim.tenantId, 'settlement.failed', {
          settlementNo: failed.settlementNo,
          claimNo: claim.claimNo,
          amount: failed.amount,
          reason: String(err)
        }).catch(console.error);
      }
    }, env.SETTLEMENT_DELAY_MS);
  }
};

export const listSettlements = async (tenantId: string, query: {
  status?: string; hospitalId?: string; page?: number; limit?: number; isSandbox?: boolean;
}) => {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where: Record<string, unknown> = { tenantId, isSandbox: query.isSandbox ?? false };
  if (query.status) where.status = query.status;
  if (query.hospitalId) where.hospitalId = query.hospitalId;

  const [settlements, total] = await Promise.all([
    prisma.settlement.findMany({
      where,
      include: {
        claim: { select: { claimNo: true, visitType: true, visitDate: true } },
        hospital: { select: { name: true, city: true } },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.settlement.count({ where }),
  ]);

  const totalPaid = await prisma.settlement.aggregate({
    where: { tenantId, status: 'COMPLETED', isSandbox: query.isSandbox ?? false },
    _sum: { amount: true },
  });

  return {
    settlements,
    totalPaid: totalPaid._sum.amount || 0,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
};

export const listHospitalSettlements = async (hospitalId: string, query: { status?: string; page?: number; limit?: number }) => {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where: Record<string, unknown> = { hospitalId };
  if (query.status) where.status = query.status;

  const [settlements, total] = await Promise.all([
    prisma.settlement.findMany({
      where,
      include: { claim: { select: { claimNo: true, diagnosis: true, amountClaimed: true } } },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.settlement.count({ where }),
  ]);

  const totalReceived = await prisma.settlement.aggregate({
    where: { hospitalId, status: 'COMPLETED' },
    _sum: { amount: true },
  });

  return { settlements, totalReceived: totalReceived._sum.amount || 0, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};
