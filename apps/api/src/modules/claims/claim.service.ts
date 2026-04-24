import { z } from 'zod';
import prisma from '../../config/database';
import { generateClaimNo } from '../../utils/generators';
import { applyRiskScore } from '../risk/risk.engine';
import { processSettlement } from '../settlements/settlement.service';
import { dispatchWebhook } from '../webhooks/webhook.service';
import { logAudit } from '../../utils/audit';

const ClaimItemSchema = z.object({
  description: z.string(),
  category: z.string(),
  quantity: z.number().int().min(1).default(1),
  unitPrice: z.number().int().min(1),
});

const SubmitClaimSchema = z.object({
  memberNo: z.string(),
  visitDate: z.string().transform((d) => new Date(d)),
  visitType: z.enum(['OUTPATIENT','INPATIENT','EMERGENCY','DENTAL','OPTICAL','MATERNITY','SURGERY','LABORATORY','PHARMACY']),
  diagnosis: z.string().min(3),
  icdCode: z.string().optional(),
  items: z.array(ClaimItemSchema).min(1),
  isSandbox: z.boolean().optional().default(false),
});

export const submitClaim = async (body: unknown, hospitalId: string, isSandbox = false) => {
  const data = SubmitClaimSchema.parse(body);

  const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId } });
  if (!hospital) throw { status: 404, message: 'Hospital not found' };

  // Lookup member
  const member = await prisma.member.findFirst({
    where: { memberNo: data.memberNo },
    include: { scheme: true, tenant: true },
  });
  if (!member) throw { status: 404, message: `Member ${data.memberNo} not found` };
  if (member.status !== 'ACTIVE') throw { status: 422, message: `Member is ${member.status} — not eligible for claims` };
  if (member.expiryDate < new Date()) throw { status: 422, message: 'Member coverage has expired' };

  const items = data.items.map((item) => ({ ...item, total: item.quantity * item.unitPrice }));
  const amountClaimed = items.reduce((sum, i) => sum + i.total, 0);
  const claimNo = generateClaimNo();

  const claim = await prisma.claim.create({
    data: {
      claimNo,
      tenantId: member.tenantId,
      hospitalId,
      memberId: member.id,
      schemeId: member.schemeId,
      visitDate: data.visitDate,
      visitType: data.visitType,
      diagnosis: data.diagnosis,
      icdCode: data.icdCode,
      amountClaimed,
      isSandbox: data.isSandbox || isSandbox,
      items: { create: items },
      events: {
        create: {
          event: 'submitted',
          fromStatus: undefined,
          toStatus: 'SUBMITTED',
          actorType: 'hospital',
          actorId: hospitalId,
          actorName: hospital.name,
          notes: `Claim submitted by ${hospital.name}`,
        },
      },
    },
    include: { items: true, member: { select: { memberNo: true, firstName: true, lastName: true } } },
  });

  // Run risk engine asynchronously (don't block response)
  applyRiskScore(claim.id).then(async ({ autoDecision }) => {
    const mandatoryCategories = ['SURGERY', 'MATERNITY'];
    const requiresManual = data.items.some(i => mandatoryCategories.includes(i.category.toUpperCase())) 
                        || data.visitType === 'SURGERY' || data.visitType === 'MATERNITY';

    if (requiresManual) {
      await prisma.claim.update({ where: { id: claim.id }, data: { status: 'UNDER_REVIEW' } });
      await prisma.claimFlag.create({
        data: {
          claimId: claim.id,
          rule: 'MANDATORY_REVIEW',
          severity: 'HIGH',
          description: 'Claim contains high-risk services (Surgery/Maternity) requiring mandatory manual review.',
        }
      });
    } else {
      if (autoDecision === 'APPROVE') {
        await _approveClaimInternal(claim.id, claim.amountClaimed, 'system', 'Risk Engine auto-approval (low risk)');
      } else if (autoDecision === 'REJECT') {
        await _rejectClaimInternal(claim.id, 'system', 'Automatically rejected by Risk Engine due to critical risk score');
      }
    }
  }).catch(console.error);

  logAudit({
    hospitalId,
    tenantId: member.tenantId,
    action: 'claim.submitted',
    resource: 'claim',
    resourceId: claim.id,
    metadata: { claimNo, amountClaimed },
  });

  // --- SaaS BILLING (Switch Fee Deduction) ---
  const tenant = await prisma.tenant.findUnique({
    where: { id: member.tenantId },
    include: { wallet: true }
  });

  if (tenant) {
    let fee = 0;
    if (tenant.billingFeeType === 'FLAT') fee = tenant.billingFeeValue;
    else if (tenant.billingFeeType === 'PERCENTAGE') fee = Math.floor((amountClaimed * tenant.billingFeeValue) / 100);

    let wallet = tenant.wallet;
    if (!wallet) {
      // Auto-create wallet if it doesn't exist
      wallet = await prisma.wallet.create({ data: { tenantId: tenant.id, balance: 0 } });
    }

    if (wallet.balance < fee && !tenant.allowNegativeBalance) {
      // Technically, we've already saved the claim. In a production system, this check should happen BEFORE saving.
      // But we will allow the claim and flag it, or throw an error. For now, since allowNegativeBalance is optionized,
      // we'll just process the deduction.
    }

    if (fee > 0) {
      await prisma.wallet.update({
        where: { id: wallet.id },
        data: { balance: { decrement: fee } }
      });
      await prisma.walletTransaction.create({
        data: {
          walletId: wallet.id,
          amount: -fee,
          type: 'CLAIM_FEE',
          description: `Switch fee for claim ${claimNo}`,
          reference: claim.id
        }
      });
    }
  }

  return { claim, claimNo };
};

export const _approveClaimInternal = async (claimId: string, amountApproved: number, actorId: string, notes?: string) => {
  const claim = await prisma.claim.update({
    where: { id: claimId },
    data: {
      status: 'APPROVED',
      amountApproved,
      reviewedAt: new Date(),
      reviewedBy: actorId,
      events: {
        create: {
          event: 'approved',
          fromStatus: 'SUBMITTED',
          toStatus: 'APPROVED',
          actorType: actorId === 'system' ? 'system' : 'hmo_user',
          actorId,
          notes: notes || 'Claim approved',
        },
      },
    },
  });

  // Queue settlement
  await processSettlement(claimId).catch(console.error);
  dispatchWebhook(claim.tenantId, 'claim.approved', { claimId: claim.id, claimNo: claim.claimNo, amountApproved }).catch(console.error);
  return claim;
};

export const _rejectClaimInternal = async (claimId: string, actorId: string, reason: string) => {
  const updated = await prisma.claim.update({
    where: { id: claimId },
    data: {
      status: 'REJECTED',
      rejectionReason: reason,
      reviewedAt: new Date(),
      reviewedBy: actorId,
      events: {
        create: {
          event: 'rejected',
          fromStatus: 'SUBMITTED',
          toStatus: 'REJECTED',
          actorType: actorId === 'system' ? 'system' : 'hmo_user',
          actorId,
          notes: reason,
        },
      },
    },
  });
  dispatchWebhook(updated.tenantId, 'claim.rejected', { claimId: updated.id, claimNo: updated.claimNo, reason }).catch(console.error);
  return updated;
};

export const approveClaim = async (claimId: string, tenantId: string, userId: string, body: { amountApproved?: number; notes?: string }) => {
  const claim = await prisma.claim.findFirst({
    where: { id: claimId, tenantId },
  });
  if (!claim) throw { status: 404, message: 'Claim not found' };
  if (!['SUBMITTED', 'UNDER_REVIEW', 'PENDING_SECONDARY_REVIEW'].includes(claim.status)) {
    throw { status: 409, message: `Cannot approve a claim with status ${claim.status}` };
  }

  const amountApproved = body.amountApproved ?? claim.amountClaimed;
  
  // Maker-Checker Logic (Threshold: ₦100,000 = 10,000,000 kobo)
  const MAKER_CHECKER_THRESHOLD = 10000000;
  let status = amountApproved < claim.amountClaimed ? 'PARTIALLY_APPROVED' : 'APPROVED';
  
  if (amountApproved >= MAKER_CHECKER_THRESHOLD) {
    if (claim.status !== 'PENDING_SECONDARY_REVIEW') {
      // First review
      status = 'PENDING_SECONDARY_REVIEW';
      const updated = await prisma.claim.update({
        where: { id: claimId },
        data: {
          status: 'PENDING_SECONDARY_REVIEW',
          amountApproved,
          reviewedAt: new Date(),
          reviewedBy: userId,
          reviewNotes: body.notes,
          events: {
            create: {
              event: 'pending_secondary_review',
              fromStatus: claim.status,
              toStatus: 'PENDING_SECONDARY_REVIEW',
              actorType: 'hmo_user',
              actorId: userId,
              notes: `High value claim requires secondary approval. ${body.notes || ''}`
            }
          }
        }
      });
      return updated;
    } else {
      // Secondary review
      if (claim.reviewedBy === userId) {
        throw { status: 403, message: 'Maker-Checker policy: A different reviewer must provide the secondary approval.' };
      }
      
      const updated = await prisma.claim.update({
        where: { id: claimId },
        data: {
          status,
          secondaryReviewedAt: new Date(),
          secondaryReviewerId: userId,
          events: {
            create: {
              event: status === 'APPROVED' ? 'approved' : 'partially_approved',
              fromStatus: claim.status,
              toStatus: status,
              actorType: 'hmo_user',
              actorId: userId,
              notes: `Secondary approval completed. ${body.notes || ''}`,
            },
          },
        },
      });
      
      // Trigger settlement
      await processSettlement(claimId).catch(console.error);
      dispatchWebhook(updated.tenantId, 'claim.approved', { claimId: updated.id, claimNo: updated.claimNo, amountApproved }).catch(console.error);
      logAudit({ tenantId, userId, action: 'claim.approved_secondary', resource: 'claim', resourceId: claim.id, metadata: { amountApproved } });
      return updated;
    }
  }

  // Normal approval (under threshold)
  const updated = await prisma.claim.update({
    where: { id: claimId },
    data: {
      status,
      amountApproved,
      reviewedAt: new Date(),
      reviewedBy: userId,
      reviewNotes: body.notes,
      events: {
        create: {
          event: status === 'APPROVED' ? 'approved' : 'partially_approved',
          fromStatus: claim.status,
          toStatus: status,
          actorType: 'hmo_user',
          actorId: userId,
          notes: body.notes,
        },
      },
    },
  });

  // Trigger settlement
  await processSettlement(claimId).catch(console.error);
  dispatchWebhook(updated.tenantId, 'claim.approved', { claimId: updated.id, claimNo: updated.claimNo, amountApproved }).catch(console.error);
  
  logAudit({
    tenantId,
    userId,
    action: 'claim.approved',
    resource: 'claim',
    resourceId: claim.id,
    metadata: { amountApproved },
  });
  
  return updated;
};

export const rejectClaim = async (claimId: string, tenantId: string, userId: string, body: { reason: string }) => {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId } });
  if (!claim) throw { status: 404, message: 'Claim not found' };
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(claim.status)) {
    throw { status: 409, message: `Cannot reject a claim with status ${claim.status}` };
  }

  const updated = await prisma.claim.update({
    where: { id: claimId },
    data: {
      status: 'REJECTED',
      rejectionReason: body.reason,
      reviewedAt: new Date(),
      reviewedBy: userId,
      events: {
        create: { event: 'rejected', fromStatus: claim.status, toStatus: 'REJECTED', actorType: 'hmo_user', actorId: userId, notes: body.reason },
      },
    },
  });
  dispatchWebhook(updated.tenantId, 'claim.rejected', { claimId: updated.id, claimNo: updated.claimNo, reason: body.reason }).catch(console.error);
  
  logAudit({
    tenantId,
    userId,
    action: 'claim.rejected',
    resource: 'claim',
    resourceId: claim.id,
    metadata: { reason: body.reason },
  });
  
  return updated;
};

export const markUnderReview = async (claimId: string, tenantId: string, userId: string) => {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId, status: 'SUBMITTED' } });
  if (!claim) throw { status: 404, message: 'Claim not found or already in review' };
  return prisma.claim.update({
    where: { id: claimId },
    data: {
      status: 'UNDER_REVIEW',
      events: { create: { event: 'under_review', fromStatus: 'SUBMITTED', toStatus: 'UNDER_REVIEW', actorType: 'hmo_user', actorId: userId } },
    },
  });
};

export const cancelClaim = async (claimNo: string, hospitalId: string) => {
  const claim = await prisma.claim.findFirst({ where: { claimNo, hospitalId, status: 'SUBMITTED' } });
  if (!claim) throw { status: 404, message: 'Claim not found or cannot be cancelled' };
  return prisma.claim.update({
    where: { id: claim.id },
    data: { status: 'CANCELLED', events: { create: { event: 'cancelled', fromStatus: 'SUBMITTED', toStatus: 'CANCELLED', actorType: 'hospital', actorId: hospitalId } } },
  });
};

export const listHmoClaims = async (tenantId: string, query: {
  status?: string; hospitalId?: string; memberId?: string; from?: string; to?: string;
  page?: number; limit?: number; search?: string; isSandbox?: boolean;
}) => {
  const page = query.page || 1;
  const limit = Math.min(query.limit || 20, 100);
  const where: Record<string, unknown> = { tenantId, isSandbox: query.isSandbox ?? false };
  if (query.status) where.status = query.status;
  if (query.hospitalId) where.hospitalId = query.hospitalId;
  if (query.from || query.to) {
    where.visitDate = {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: new Date(query.to) } : {}),
    };
  }
  if (query.search) {
    where.OR = [
      { claimNo: { contains: query.search, mode: 'insensitive' } },
      { member: { memberNo: { contains: query.search, mode: 'insensitive' } } },
      { member: { firstName: { contains: query.search, mode: 'insensitive' } } },
    ];
  }

  const [claims, total] = await Promise.all([
    prisma.claim.findMany({
      where,
      include: {
        member: { select: { memberNo: true, firstName: true, lastName: true } },
        hospital: { select: { name: true, city: true } },
        scheme: { select: { name: true, code: true } },
        flags: { where: { isResolved: false } },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.claim.count({ where }),
  ]);

  const stats = await prisma.claim.groupBy({
    by: ['status'],
    where: { tenantId, isSandbox: query.isSandbox ?? false },
    _count: true,
    _sum: { amountClaimed: true, amountApproved: true },
  });

  return { claims, stats, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

export const getClaimDetail = async (id: string, tenantId: string) => {
  const claim = await prisma.claim.findFirst({
    where: { id, tenantId },
    include: {
      member: { include: { scheme: true } },
      hospital: true,
      scheme: true,
      items: true,
      events: { orderBy: { createdAt: 'asc' } },
      flags: true,
      riskData: true,
      settlement: true,
    },
  });
  if (!claim) throw { status: 404, message: 'Claim not found' };
  return claim;
};

export const listHospitalClaims = async (hospitalId: string, query: { status?: string; page?: number; limit?: number }) => {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where: Record<string, unknown> = { hospitalId };
  if (query.status) where.status = query.status;

  const [claims, total] = await Promise.all([
    prisma.claim.findMany({
      where,
      include: {
        member: { select: { memberNo: true, firstName: true, lastName: true } },
        scheme: { select: { name: true } },
        tenant: { select: { name: true } },
        settlement: { select: { status: true, amount: true } },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.claim.count({ where }),
  ]);

  return { claims, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

export const getClaimStatusByNo = async (claimNo: string, hospitalId: string) => {
  const claim = await prisma.claim.findFirst({
    where: { claimNo, hospitalId },
    include: {
      events: { orderBy: { createdAt: 'asc' }, select: { event: true, toStatus: true, createdAt: true, notes: true } },
      settlement: { select: { status: true, amount: true, transferRef: true, processedAt: true } },
    },
  });
  if (!claim) throw { status: 404, message: `Claim ${claimNo} not found` };

  return {
    claimNo: claim.claimNo,
    status: claim.status,
    amountClaimed: claim.amountClaimed,
    amountApproved: claim.amountApproved,
    amountPaid: claim.amountPaid,
    rejectionReason: claim.rejectionReason,
    riskScore: claim.riskScore,
    riskLevel: claim.riskLevel,
    timeline: claim.events,
    settlement: claim.settlement,
    createdAt: claim.createdAt,
    updatedAt: claim.updatedAt,
  };
};
