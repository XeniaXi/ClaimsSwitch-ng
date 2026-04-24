import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import prisma from '../../config/database';
import env from '../../config/env';
import { generateSlug, generateApiKey } from '../../utils/generators';
import { logAudit } from '../../utils/audit';
import { z } from 'zod';

// ── Schemas ────────────────────────────────────────────────────────────────

const RegisterHmoSchema = z.object({
  tenantName: z.string().min(2),
  email: z.string().email(),
  phone: z.string().min(7),
  password: z.string().min(8),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  state: z.string().optional(),
  nhisLicense: z.string().optional(),
  rcNumber: z.string().optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const RegisterHospitalSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().min(7),
  password: z.string().min(8),
  address: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  nhisCode: z.string().optional(),
  bankName: z.string().optional(),
  accountNo: z.string().optional(),
  accountName: z.string().optional(),
});

// ── Token Helpers ──────────────────────────────────────────────────────────

const signAccessToken = (payload: object) =>
  jwt.sign(payload, env.JWT_SECRET, { expiresIn: '15m' });

const signRefreshToken = () => uuidv4();

// ── HMO Auth ───────────────────────────────────────────────────────────────

export const registerHmo = async (body: z.infer<typeof RegisterHmoSchema>) => {
  const data = RegisterHmoSchema.parse(body);

  const existingEmail = await prisma.tenant.findUnique({ where: { email: data.email } });
  if (existingEmail) throw { status: 409, message: 'An HMO with this email already exists' };

  const slug = generateSlug(data.tenantName);
  const existingSlug = await prisma.tenant.findUnique({ where: { slug } });
  if (existingSlug) throw { status: 409, message: 'An HMO with a similar name already exists' };

  const hashedPassword = await bcrypt.hash(data.password, 12);

  const tenant = await prisma.tenant.create({
    data: {
      name: data.tenantName,
      slug,
      email: data.email,
      phone: data.phone,
      state: data.state,
      nhisLicense: data.nhisLicense,
      rcNumber: data.rcNumber,
    },
  });

  const user = await prisma.tenantUser.create({
    data: {
      tenantId: tenant.id,
      email: data.email,
      password: hashedPassword,
      firstName: data.firstName,
      lastName: data.lastName,
      role: 'OWNER',
    },
  });

  const defaultKeyRaw = generateApiKey(false);
  const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

  // Issue a default live API key for the HMO
  await prisma.apiKey.create({
    data: {
      key: hashKey(defaultKeyRaw),
      name: 'Default HMO Key',
      tenantId: tenant.id,
    },
  });

  const accessToken = signAccessToken({
    sub: user.id,
    tenantId: tenant.id,
    role: user.role,
    type: 'hmo_user',
  });

  return { tenant, user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, role: user.role }, accessToken };
};

export const loginHmo = async (body: unknown) => {
  const { email, password } = LoginSchema.parse(body);

  const user = await prisma.tenantUser.findFirst({
    where: { email, isActive: true },
    include: { tenant: true },
  });

  if (!user) throw { status: 401, message: 'Invalid email or password' };

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) throw { status: 401, message: 'Invalid email or password' };

  // Update last login
  await prisma.tenantUser.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  logAudit({
    tenantId: user.tenantId,
    userId: user.id,
    action: 'user.login',
    resource: 'auth',
    metadata: { email },
  });

  const accessToken = signAccessToken({
    sub: user.id,
    tenantId: user.tenantId,
    role: user.role,
    type: 'hmo_user',
  });

  const refreshToken = signRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      token: refreshToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      tenantId: user.tenantId,
      tenant: { id: user.tenant.id, name: user.tenant.name, slug: user.tenant.slug, logoUrl: user.tenant.logoUrl },
    },
  };
};

export const refreshHmoToken = async (body: { refreshToken: string }) => {
  const record = await prisma.refreshToken.findUnique({
    where: { token: body.refreshToken },
    include: { user: true },
  });
  if (!record || record.expiresAt < new Date()) throw { status: 401, message: 'Invalid or expired refresh token' };

  await prisma.refreshToken.delete({ where: { id: record.id } });

  const accessToken = signAccessToken({
    sub: record.user.id,
    tenantId: record.user.tenantId,
    role: record.user.role,
    type: 'hmo_user',
  });

  const newRefreshToken = signRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: record.user.id,
      token: newRefreshToken,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  return { accessToken, refreshToken: newRefreshToken };
};

export const logoutHmo = async (userId: string) => {
  await prisma.refreshToken.deleteMany({ where: { userId } });
};

export const getHmoProfile = async (userId: string, tenantId: string) => {
  const user = await prisma.tenantUser.findUnique({
    where: { id: userId },
    include: { tenant: true },
  });
  if (!user || user.tenantId !== tenantId) throw { status: 404, message: 'User not found' };
  return user;
};

// ── Hospital Auth ──────────────────────────────────────────────────────────

export const registerHospital = async (body: unknown) => {
  const data = RegisterHospitalSchema.parse(body);

  const existing = await prisma.hospital.findUnique({ where: { email: data.email } });
  if (existing) throw { status: 409, message: 'Hospital with this email already exists' };

  const hashedPassword = await bcrypt.hash(data.password, 12);

  const hospital = await prisma.hospital.create({
    data: {
      name: data.name,
      email: data.email,
      phone: data.phone,
      address: data.address,
      city: data.city,
      state: data.state,
      nhisCode: data.nhisCode,
      bankName: data.bankName,
      accountNo: data.accountNo,
      accountName: data.accountName,
      password: hashedPassword,
    },
  });

  const liveKeyRaw = generateApiKey(false);
  const sandboxKeyRaw = generateApiKey(true);

  const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

  await Promise.all([
    prisma.apiKey.create({ data: { key: hashKey(liveKeyRaw), name: 'Live Key', hospitalId: hospital.id } }),
    prisma.apiKey.create({ data: { key: hashKey(sandboxKeyRaw), name: 'Sandbox Key', hospitalId: hospital.id, isSandbox: true } }),
  ]);

  const accessToken = signAccessToken({ sub: hospital.id, email: hospital.email, type: 'hospital' });

  return {
    hospital: { id: hospital.id, name: hospital.name, email: hospital.email, isVerified: hospital.isVerified },
    liveApiKey: liveKeyRaw,
    sandboxApiKey: sandboxKeyRaw,
    accessToken,
  };
};

export const loginHospital = async (body: unknown) => {
  const { email, password } = LoginSchema.parse(body);

  const hospital = await prisma.hospital.findUnique({ where: { email } });
  if (!hospital || !hospital.isActive) throw { status: 401, message: 'Invalid email or password' };

  const valid = await bcrypt.compare(password, hospital.password);
  if (!valid) throw { status: 401, message: 'Invalid email or password' };

  logAudit({
    hospitalId: hospital.id,
    action: 'hospital.login',
    resource: 'auth',
    metadata: { email },
  });

  const accessToken = signAccessToken({ sub: hospital.id, email: hospital.email, type: 'hospital' });

  return {
    accessToken,
    hospital: { id: hospital.id, name: hospital.name, email: hospital.email, isVerified: hospital.isVerified, state: hospital.state },
  };
};

export const getHospitalProfile = async (hospitalId: string) => {
  const hospital = await prisma.hospital.findUnique({
    where: { id: hospitalId },
    include: { apiKeys: { where: { isActive: true }, select: { id: true, key: true, name: true, isSandbox: true, lastUsedAt: true } } },
  });
  if (!hospital) throw { status: 404, message: 'Hospital not found' };
  // Omit password
  const { password: _p, ...safe } = hospital;
  return safe;
};
