import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { generateApiKey, generateMemberNo, generateClaimNo, generateSettlementNo } from '../src/utils/generators';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Seeding ClaimsSwitch database...');

  // HMO Tenant
  const tenant = await prisma.tenant.upsert({
    where: { slug: 'hygeia-hmo' },
    update: {},
    create: {
      name: 'Hygeia HMO',
      slug: 'hygeia-hmo',
      email: 'admin@hygeiahmo.com',
      phone: '+234 800 123 4567',
      state: 'Lagos',
      nhisLicense: 'NHIS/HMO/001',
    },
  });

  const hashed = await bcrypt.hash('Password123!', 12);
  await prisma.tenantUser.upsert({
    where: { tenantId_email: { tenantId: tenant.id, email: 'admin@hygeiahmo.com' } },
    update: {},
    create: { tenantId: tenant.id, email: 'admin@hygeiahmo.com', password: hashed, firstName: 'Chidi', lastName: 'Okeke', role: 'OWNER' },
  });

  const scheme = await prisma.hmoScheme.upsert({
    where: { tenantId_code: { tenantId: tenant.id, code: 'HYG-STD-001' } },
    update: {},
    create: {
      tenantId: tenant.id, name: 'Standard Plan', code: 'HYG-STD-001',
      annualLimit: 50000000, perVisitLimit: 5000000,
      coveredServices: ['OUTPATIENT', 'INPATIENT', 'LABORATORY', 'PHARMACY'],
      copayPercentage: 10,
    },
  });

  const hospital = await prisma.hospital.upsert({
    where: { email: 'info@glorymedical.com' },
    update: {},
    create: {
      name: 'Glory Medical Centre', email: 'info@glorymedical.com',
      phone: '+234 801 234 5678', address: '12 Marina St', city: 'Lagos',
      state: 'Lagos', nhisCode: 'NHIS/HOSP/001',
      password: hashed, isVerified: true,
      bankName: 'GTBank', accountNo: '0123456789', accountName: 'Glory Medical Centre',
    },
  });

  await prisma.apiKey.upsert({
    where: { key: 'cs_sandbox_glory001' },
    update: {},
    create: { key: 'cs_sandbox_glory001', name: 'Glory Sandbox Key', hospitalId: hospital.id, isSandbox: true },
  });

  const member = await prisma.member.upsert({
    where: { tenantId_memberNo: { tenantId: tenant.id, memberNo: 'HYG-SEED01' } },
    update: {},
    create: {
      tenantId: tenant.id, schemeId: scheme.id, hospitalId: hospital.id,
      memberNo: 'HYG-SEED01', firstName: 'Amaka', lastName: 'Nwosu',
      dateOfBirth: new Date('1990-05-15'), gender: 'FEMALE',
      phone: '+234 802 345 6789', state: 'Lagos',
      expiryDate: new Date('2026-12-31'),
    },
  });

  console.log('✅ Seed complete!');
  console.log('   HMO Login: admin@hygeiahmo.com / Password123!');
  console.log('   Hospital Login: info@glorymedical.com / Password123!');
  console.log('   Test Member No: HYG-SEED01');
  console.log('   Sandbox API Key: cs_sandbox_glory001');
}

main().catch(console.error).finally(() => prisma.$disconnect());
