import { z } from 'zod';
import bcrypt from 'bcryptjs';
import prisma from '../../config/database';

export const getTenantProfile = async (tenantId: string) => {
  return prisma.tenant.findUnique({
    where: { id: tenantId },
    include: {
      _count: { select: { members: true, claims: true, schemes: true } },
    },
  });
};

export const updateTenant = async (tenantId: string, body: Record<string, unknown>) => {
  const allowed = ['name', 'phone', 'address', 'state', 'logoUrl', 'website', 'riskSettings'];
  const data = Object.fromEntries(Object.entries(body).filter(([k]) => allowed.includes(k)));
  return prisma.tenant.update({ where: { id: tenantId }, data });
};

export const getDashboardStats = async (tenantId: string, isSandbox = false) => {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const [
    totalClaims, pendingClaims, approvedClaims, rejectedClaims,
    claimsThisMonth, claimsLastMonth,
    totalMembers, activeMembers,
    settlements, settledThisMonth,
    flaggedClaims,
  ] = await Promise.all([
    prisma.claim.count({ where: { tenantId, isSandbox } }),
    prisma.claim.count({ where: { tenantId, isSandbox, status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
    prisma.claim.count({ where: { tenantId, isSandbox, status: { in: ['APPROVED', 'PARTIALLY_APPROVED', 'SETTLED'] } } }),
    prisma.claim.count({ where: { tenantId, isSandbox, status: 'REJECTED' } }),
    prisma.claim.count({ where: { tenantId, isSandbox, createdAt: { gte: startOfMonth } } }),
    prisma.claim.count({ where: { tenantId, isSandbox, createdAt: { gte: startOfLastMonth, lt: startOfMonth } } }),
    prisma.member.count({ where: { tenantId } }),
    prisma.member.count({ where: { tenantId, status: 'ACTIVE' } }),
    prisma.settlement.aggregate({ where: { tenantId, isSandbox, status: 'COMPLETED' }, _sum: { amount: true } }),
    prisma.settlement.aggregate({ where: { tenantId, isSandbox, status: 'COMPLETED', createdAt: { gte: startOfMonth } }, _sum: { amount: true } }),
    prisma.claimFlag.count({ where: { claim: { tenantId, isSandbox }, isResolved: false } }),
  ]);

  const claimsGrowth = claimsLastMonth > 0
    ? ((claimsThisMonth - claimsLastMonth) / claimsLastMonth * 100).toFixed(1)
    : null;

  return {
    claims: { total: totalClaims, pending: pendingClaims, approved: approvedClaims, rejected: rejectedClaims, thisMonth: claimsThisMonth, growth: claimsGrowth },
    members: { total: totalMembers, active: activeMembers },
    settlements: { totalPaid: settlements._sum.amount || 0, thisMonth: settledThisMonth._sum.amount || 0 },
    riskAlerts: flaggedClaims,
    approvalRate: totalClaims > 0 ? ((approvedClaims / totalClaims) * 100).toFixed(1) : '0',
  };
};

const SchemeSchema = z.object({
  name: z.string().min(2),
  code: z.string().min(2),
  description: z.string().optional(),
  annualLimit: z.number().int().optional(),
  perVisitLimit: z.number().int().optional(),
  coveredServices: z.array(z.string()).optional(),
  copayPercentage: z.number().int().min(0).max(100).default(0),
  copayFlat: z.number().int().min(0).default(0),
});

export const createScheme = async (tenantId: string, body: unknown) => {
  const data = SchemeSchema.parse(body);
  const existing = await prisma.hmoScheme.findFirst({ where: { tenantId, code: data.code } });
  if (existing) throw { status: 409, message: `Scheme code ${data.code} already exists` };
  return prisma.hmoScheme.create({ data: { tenantId, ...data } });
};

export const updateScheme = async (id: string, tenantId: string, body: unknown) => {
  const existing = await prisma.hmoScheme.findFirst({ where: { id, tenantId } });
  if (!existing) throw { status: 404, message: 'Scheme not found' };
  const data = SchemeSchema.partial().parse(body);
  return prisma.hmoScheme.update({ where: { id }, data });
};

export const inviteUser = async (tenantId: string, body: {
  email: string; firstName: string; lastName: string; role: string; password: string;
}) => {
  const existing = await prisma.tenantUser.findFirst({ where: { tenantId, email: body.email } });
  if (existing) throw { status: 409, message: 'User with this email already exists' };
  const hashed = await bcrypt.hash(body.password, 12);
  const user = await prisma.tenantUser.create({
    data: { tenantId, email: body.email, firstName: body.firstName, lastName: body.lastName, role: body.role as 'OWNER' | 'ADMIN' | 'REVIEWER' | 'FINANCE' | 'STAFF', password: hashed },
    select: { id: true, email: true, firstName: true, lastName: true, role: true, createdAt: true },
  });
  return user;
};
