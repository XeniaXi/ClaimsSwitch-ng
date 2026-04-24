import { z } from 'zod';
import prisma from '../../config/database';

const EligibilitySchema = z.object({
  memberNo: z.string(),
  visitType: z.string().optional(),
  serviceCategory: z.string().optional(),
});

export const checkEligibility = async (body: unknown) => {
  const { memberNo, visitType, serviceCategory } = EligibilitySchema.parse(body);

  const member = await prisma.member.findFirst({
    where: { memberNo },
    include: {
      scheme: true,
      tenant: { select: { id: true, name: true, logoUrl: true, phone: true } },
    },
  });

  if (!member) {
    return {
      eligible: false,
      reason: 'MEMBER_NOT_FOUND',
      message: `No member found with number ${memberNo}`,
    };
  }

  // Check status
  if (member.status !== 'ACTIVE') {
    return {
      eligible: false,
      reason: 'MEMBER_INACTIVE',
      message: `Member status is ${member.status}`,
      member: { memberNo: member.memberNo, fullName: `${member.firstName} ${member.lastName}`, status: member.status },
    };
  }

  // Check expiry
  if (member.expiryDate < new Date()) {
    return {
      eligible: false,
      reason: 'COVERAGE_EXPIRED',
      message: `Coverage expired on ${member.expiryDate.toLocaleDateString('en-NG')}`,
      member: { memberNo: member.memberNo, fullName: `${member.firstName} ${member.lastName}`, expiryDate: member.expiryDate },
    };
  }

  // Check service coverage
  if (serviceCategory && member.scheme.coveredServices.length > 0) {
    const covered = member.scheme.coveredServices.some(
      (s) => s.toLowerCase() === serviceCategory.toLowerCase()
    );
    if (!covered) {
      return {
        eligible: false,
        reason: 'SERVICE_NOT_COVERED',
        message: `Service category "${serviceCategory}" is not covered under ${member.scheme.name}`,
        coveredServices: member.scheme.coveredServices,
      };
    }
  }

  // Calculate remaining annual limit (if applicable)
  let usedThisYear = 0;
  if (member.scheme.annualLimit) {
    const startOfYear = new Date(new Date().getFullYear(), 0, 1);
    const settled = await prisma.claim.aggregate({
      where: {
        memberId: member.id,
        status: { in: ['APPROVED', 'PARTIALLY_APPROVED', 'SETTLED'] },
        createdAt: { gte: startOfYear },
      },
      _sum: { amountApproved: true },
    });
    usedThisYear = settled._sum.amountApproved || 0;
  }

  const remainingLimit = member.scheme.annualLimit
    ? member.scheme.annualLimit - usedThisYear
    : null;

  return {
    eligible: true,
    reason: 'ELIGIBLE',
    message: 'Member is eligible for treatment',
    member: {
      memberNo: member.memberNo,
      fullName: `${member.firstName} ${member.lastName}`,
      dateOfBirth: member.dateOfBirth,
      gender: member.gender,
      phone: member.phone,
      status: member.status,
      expiryDate: member.expiryDate,
    },
    scheme: {
      name: member.scheme.name,
      code: member.scheme.code,
      perVisitLimit: member.scheme.perVisitLimit,
      annualLimit: member.scheme.annualLimit,
      remainingLimit,
      coveredServices: member.scheme.coveredServices,
      copayPercentage: member.scheme.copayPercentage,
      copayFlat: member.scheme.copayFlat,
    },
    hmo: member.tenant,
  };
};
