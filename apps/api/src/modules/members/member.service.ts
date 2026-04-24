import { z } from 'zod';
import prisma from '../../config/database';
import { generateMemberNo } from '../../utils/generators';

const CreateMemberSchema = z.object({
  schemeId: z.string(),
  memberNo: z.string().optional(),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  otherNames: z.string().optional(),
  dateOfBirth: z.string().transform((d) => new Date(d)),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
  phone: z.string().min(7),
  email: z.string().email().optional(),
  address: z.string().optional(),
  state: z.string().optional(),
  employerName: z.string().optional(),
  employeeId: z.string().optional(),
  expiryDate: z.string().transform((d) => new Date(d)),
  hospitalId: z.string().optional(),
});

export const listMembers = async (tenantId: string, query: { search?: string; status?: string; schemeId?: string; page?: number; limit?: number }) => {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const skip = (page - 1) * limit;

  const where: Record<string, unknown> = { tenantId };
  if (query.status) where.status = query.status;
  if (query.schemeId) where.schemeId = query.schemeId;
  if (query.search) {
    where.OR = [
      { firstName: { contains: query.search, mode: 'insensitive' } },
      { lastName: { contains: query.search, mode: 'insensitive' } },
      { memberNo: { contains: query.search, mode: 'insensitive' } },
      { phone: { contains: query.search } },
    ];
  }

  const [members, total] = await Promise.all([
    prisma.member.findMany({
      where,
      include: { scheme: { select: { name: true, code: true } } },
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
    }),
    prisma.member.count({ where }),
  ]);

  return { members, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
};

export const getMember = async (id: string, tenantId: string) => {
  const member = await prisma.member.findFirst({
    where: { id, tenantId },
    include: {
      scheme: true,
      hospital: { select: { id: true, name: true, city: true } },
      claims: { orderBy: { createdAt: 'desc' }, take: 5 },
    },
  });
  if (!member) throw { status: 404, message: 'Member not found' };
  return member;
};

export const createMember = async (body: unknown, tenantId: string) => {
  const data = CreateMemberSchema.parse(body);

  // Validate scheme belongs to tenant
  const scheme = await prisma.hmoScheme.findFirst({ where: { id: data.schemeId, tenantId } });
  if (!scheme) throw { status: 404, message: 'Scheme not found or does not belong to this HMO' };

  const memberNo = data.memberNo || generateMemberNo(
    (await prisma.tenant.findUnique({ where: { id: tenantId } }))?.slug || 'HMO'
  );

  const existing = await prisma.member.findFirst({ where: { tenantId, memberNo } });
  if (existing) throw { status: 409, message: `Member number ${memberNo} already exists` };

  return prisma.member.create({
    data: {
      tenantId,
      schemeId: data.schemeId,
      hospitalId: data.hospitalId,
      memberNo,
      firstName: data.firstName,
      lastName: data.lastName,
      otherNames: data.otherNames,
      dateOfBirth: data.dateOfBirth,
      gender: data.gender,
      phone: data.phone,
      email: data.email,
      address: data.address,
      state: data.state,
      employerName: data.employerName,
      employeeId: data.employeeId,
      expiryDate: data.expiryDate,
    },
    include: { scheme: { select: { name: true, code: true } } },
  });
};

export const updateMember = async (id: string, tenantId: string, body: Partial<z.infer<typeof CreateMemberSchema>>) => {
  const existing = await prisma.member.findFirst({ where: { id, tenantId } });
  if (!existing) throw { status: 404, message: 'Member not found' };

  return prisma.member.update({
    where: { id },
    data: {
      ...(body.firstName && { firstName: body.firstName }),
      ...(body.lastName && { lastName: body.lastName }),
      ...(body.phone && { phone: body.phone }),
      ...(body.email !== undefined && { email: body.email }),
      ...(body.address !== undefined && { address: body.address }),
      ...(body.state !== undefined && { state: body.state }),
    },
  });
};

export const deactivateMember = async (id: string, tenantId: string) => {
  const existing = await prisma.member.findFirst({ where: { id, tenantId } });
  if (!existing) throw { status: 404, message: 'Member not found' };
  return prisma.member.update({ where: { id }, data: { status: 'CANCELLED' } });
};

export const enrolMember = async (body: unknown, tenantId: string, hospitalId: string) => {
  return createMember(body, tenantId);
};

export const lookupByMemberNo = async (memberNo: string, tenantId?: string) => {
  const where: Record<string, unknown> = { memberNo };
  if (tenantId) where.tenantId = tenantId;

  const member = await prisma.member.findFirst({
    where,
    include: {
      scheme: { select: { name: true, code: true, perVisitLimit: true, coveredServices: true } },
      tenant: { select: { name: true, logoUrl: true } },
    },
  });
  if (!member) throw { status: 404, message: 'Member not found' };

  return {
    memberNo: member.memberNo,
    fullName: `${member.firstName} ${member.lastName}`,
    status: member.status,
    expiryDate: member.expiryDate,
    isActive: member.status === 'ACTIVE' && member.expiryDate > new Date(),
    scheme: member.scheme,
    hmo: member.tenant,
  };
};
