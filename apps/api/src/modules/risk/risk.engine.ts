import prisma from '../../config/database';
import { RiskLevel } from '@prisma/client';

// ──────────────────────────────────────────────────────────────────────────────
// ClaimsSwitch Risk Engine v1
// Scores claims 0-100 and flags fraud/anomaly signals
//
// Rules:
//  1. DUPLICATE_CLAIM       — Same member+hospital within 7 days (score +40)
//  2. OVERBILLING           — Amount > scheme per-visit limit by >20% (score +30)
//  3. EXPIRED_COVERAGE      — Member coverage expired (score +50)
//  4. HIGH_FREQUENCY        — Member has >4 claims in 30 days (score +25)
//  5. PROVIDER_ANOMALY      — Hospital avg claim is >2x network avg (score +20)
//  6. SERVICE_NOT_COVERED   — Claimed service not in scheme (score +35)
//
// Auto-decisions:
//  score < 25  → LOW    → auto-approve eligible
//  score 25-60 → MEDIUM → manual review
//  score 61-80 → HIGH   → manual review + flag
//  score > 80  → CRITICAL → auto-reject
// ──────────────────────────────────────────────────────────────────────────────

interface RuleResult {
  rule: string;
  triggered: boolean;
  contribution: number;
  description: string;
  severity: RiskLevel;
}

export const scoreClaimRisk = async (claimId: string): Promise<{
  score: number;
  level: RiskLevel;
  breakdown: RuleResult[];
  autoDecision: 'APPROVE' | 'REVIEW' | 'REJECT' | null;
}> => {
  const claim = await prisma.claim.findUnique({
    where: { id: claimId },
    include: {
      member: { include: { scheme: true } },
      tenant: true,
      hospital: true,
      items: true,
    },
  });

  if (!claim) throw { status: 404, message: 'Claim not found' };

  const breakdown: RuleResult[] = [];
  let totalScore = 0;

  // Load dynamic risk settings if present
  const riskSettings = (claim.tenant.riskSettings as Record<string, any>) || {};
  const getWeight = (rule: string, defaultWeight: number) => 
    typeof riskSettings[rule] === 'number' ? riskSettings[rule] : defaultWeight;

  // ── Rule 1: DUPLICATE_CLAIM ──────────────────────────────────────────────
  const sevenDaysAgo = new Date(claim.visitDate.getTime() - 7 * 24 * 60 * 60 * 1000);
  const duplicateCount = await prisma.claim.count({
    where: {
      memberId: claim.memberId,
      hospitalId: claim.hospitalId,
      id: { not: claimId },
      visitDate: { gte: sevenDaysAgo },
      status: { notIn: ['CANCELLED', 'REJECTED'] },
    },
  });
  const duplicateTrigger = duplicateCount > 0;
  const duplicateWeight = getWeight('DUPLICATE_CLAIM', 40);
  if (duplicateTrigger) totalScore += duplicateWeight;
  breakdown.push({
    rule: 'DUPLICATE_CLAIM',
    triggered: duplicateTrigger,
    contribution: duplicateTrigger ? duplicateWeight : 0,
    description: duplicateTrigger
      ? `Found ${duplicateCount} claim(s) for same member+hospital within 7 days`
      : 'No duplicate claims detected',
    severity: 'HIGH',
  });

  // ── Rule 2: OVERBILLING ──────────────────────────────────────────────────
  const perVisitLimit = claim.member.scheme.perVisitLimit;
  let overbillingTrigger = false;
  let overbillingContrib = 0;
  let overbillingDesc = 'Amount within scheme limits';
  const overbillingWeight = getWeight('OVERBILLING', 30);
  if (perVisitLimit && claim.amountClaimed > perVisitLimit * 1.2) {
    const overBy = ((claim.amountClaimed / perVisitLimit - 1) * 100).toFixed(0);
    overbillingTrigger = true;
    overbillingContrib = overbillingWeight;
    totalScore += overbillingWeight;
    overbillingDesc = `Claimed ₦${(claim.amountClaimed / 100).toFixed(0)} is ${overBy}% above scheme per-visit limit`;
  }
  breakdown.push({ rule: 'OVERBILLING', triggered: overbillingTrigger, contribution: overbillingContrib, description: overbillingDesc, severity: 'HIGH' });

  // ── Rule 3: EXPIRED_COVERAGE ─────────────────────────────────────────────
  const expiredCoverageWeight = getWeight('EXPIRED_COVERAGE', 50);
  const coverageExpired = claim.member.expiryDate < claim.visitDate;
  if (coverageExpired) totalScore += expiredCoverageWeight;
  breakdown.push({
    rule: 'EXPIRED_COVERAGE',
    triggered: coverageExpired,
    contribution: coverageExpired ? expiredCoverageWeight : 0,
    description: coverageExpired
      ? `Member coverage expired ${claim.member.expiryDate.toLocaleDateString('en-NG')}, visit date ${claim.visitDate.toLocaleDateString('en-NG')}`
      : 'Coverage valid at visit date',
    severity: 'CRITICAL',
  });

  // ── Rule 4: HIGH_FREQUENCY ───────────────────────────────────────────────
  const thirtyDaysAgo = new Date(claim.visitDate.getTime() - 30 * 24 * 60 * 60 * 1000);
  const recentClaims = await prisma.claim.count({
    where: {
      memberId: claim.memberId,
      id: { not: claimId },
      visitDate: { gte: thirtyDaysAgo },
      status: { notIn: ['CANCELLED', 'REJECTED'] },
    },
  });
  const highFreqWeight = getWeight('HIGH_FREQUENCY', 25);
  const highFreqTrigger = recentClaims > 4;
  if (highFreqTrigger) totalScore += highFreqWeight;
  breakdown.push({
    rule: 'HIGH_FREQUENCY',
    triggered: highFreqTrigger,
    contribution: highFreqTrigger ? highFreqWeight : 0,
    description: highFreqTrigger
      ? `Member has ${recentClaims} claims in the last 30 days (threshold: 4)`
      : `Member has ${recentClaims} claims in last 30 days`,
    severity: 'MEDIUM',
  });

  // ── Rule 5: PROVIDER_ANOMALY ─────────────────────────────────────────────
  const [hospitalAvg, networkAvg] = await Promise.all([
    prisma.claim.aggregate({
      where: { hospitalId: claim.hospitalId, status: { notIn: ['CANCELLED', 'REJECTED'] }, id: { not: claimId } },
      _avg: { amountClaimed: true },
    }),
    prisma.claim.aggregate({
      where: { tenantId: claim.tenantId, status: { notIn: ['CANCELLED', 'REJECTED'] }, id: { not: claimId } },
      _avg: { amountClaimed: true },
    }),
  ]);
  const hAvg = hospitalAvg._avg.amountClaimed || 0;
  const nAvg = networkAvg._avg.amountClaimed || 1;
  const providerAnomalyWeight = getWeight('PROVIDER_ANOMALY', 20);
  const providerAnomalyTrigger = hAvg > nAvg * 2 && hAvg > 0;
  if (providerAnomalyTrigger) totalScore += providerAnomalyWeight;
  breakdown.push({
    rule: 'PROVIDER_ANOMALY',
    triggered: providerAnomalyTrigger,
    contribution: providerAnomalyTrigger ? providerAnomalyWeight : 0,
    description: providerAnomalyTrigger
      ? `Hospital avg claim (₦${(hAvg / 100).toFixed(0)}) is ${(hAvg / nAvg).toFixed(1)}x network avg`
      : 'Provider claim pattern within normal range',
    severity: 'MEDIUM',
  });

  // ── Rule 6: SERVICE_NOT_COVERED ──────────────────────────────────────────
  const serviceNotCoveredWeight = getWeight('SERVICE_NOT_COVERED', 35);
  const coveredServices = claim.member.scheme.coveredServices;
  let serviceNotCovered = false;
  if (coveredServices.length > 0) {
    const claimedCategories = [...new Set(claim.items.map((i) => i.category.toUpperCase()))];
    serviceNotCovered = claimedCategories.some(
      (cat) => !coveredServices.map((s) => s.toUpperCase()).includes(cat)
    );
    if (serviceNotCovered) totalScore += serviceNotCoveredWeight;
  }
  breakdown.push({
    rule: 'SERVICE_NOT_COVERED',
    triggered: serviceNotCovered,
    contribution: serviceNotCovered ? serviceNotCoveredWeight : 0,
    description: serviceNotCovered
      ? 'One or more claimed services not covered under the member\'s scheme'
      : 'All claimed services are covered',
    severity: 'HIGH',
  });

  // ── Rule 7: LIMIT_EXCEEDED ───────────────────────────────────────────────
  const annualLimit = claim.member.scheme.annualLimit;
  let limitExceeded = false;
  let limitDesc = 'Amount within annual limits';
  if (annualLimit) {
    const currentYear = new Date().getFullYear();
    const ytdClaims = await prisma.claim.aggregate({
      where: {
        memberId: claim.memberId,
        status: { in: ['APPROVED', 'SETTLED', 'PARTIALLY_APPROVED'] },
        visitDate: {
          gte: new Date(currentYear, 0, 1),
          lt: new Date(currentYear + 1, 0, 1)
        }
      },
      _sum: { amountApproved: true }
    });
    const ytdSpend = ytdClaims._sum.amountApproved || 0;
    if (ytdSpend + claim.amountClaimed > annualLimit) {
      limitExceeded = true;
      totalScore += 100; // Automatic critical severity
      limitDesc = `YTD Spend (₦${(ytdSpend / 100).toFixed(0)}) + Claim (₦${(claim.amountClaimed / 100).toFixed(0)}) exceeds annual limit of ₦${(annualLimit / 100).toFixed(0)}`;
    }
  }
  breakdown.push({
    rule: 'LIMIT_EXCEEDED',
    triggered: limitExceeded,
    contribution: limitExceeded ? 100 : 0,
    description: limitDesc,
    severity: 'CRITICAL',
  });

  // ── Normalise score to 0-100 ─────────────────────────────────────────────
  const score = Math.min(totalScore, 100);

  let level: RiskLevel;
  let autoDecision: 'APPROVE' | 'REVIEW' | 'REJECT' | null;

  if (score < 25) {
    level = 'LOW';
    autoDecision = 'APPROVE';
  } else if (score < 61) {
    level = 'MEDIUM';
    autoDecision = 'REVIEW';
  } else if (score < 81) {
    level = 'HIGH';
    autoDecision = 'REVIEW';
  } else {
    level = 'CRITICAL';
    autoDecision = 'REJECT';
  }

  return { score, level, breakdown, autoDecision };
};

export const applyRiskScore = async (claimId: string) => {
  const { score, level, breakdown, autoDecision } = await scoreClaimRisk(claimId);

  // Upsert risk score
  await prisma.riskScore.upsert({
    where: { claimId },
    create: { claimId, score, level, breakdown: breakdown as object[] },
    update: { score, level, breakdown: breakdown as object[], computedAt: new Date() },
  });

  // Update claim risk fields
  await prisma.claim.update({
    where: { id: claimId },
    data: { riskScore: score, riskLevel: level },
  });

  // Create flags for triggered rules
  const triggeredRules = breakdown.filter((r) => r.triggered);
  for (const rule of triggeredRules) {
    const existingFlag = await prisma.claimFlag.findFirst({
      where: { claimId, rule: rule.rule, isResolved: false },
    });
    if (!existingFlag) {
      await prisma.claimFlag.create({
        data: {
          claimId,
          rule: rule.rule,
          severity: rule.severity,
          description: rule.description,
        },
      });
    }
  }

  return { score, level, breakdown, autoDecision };
};
