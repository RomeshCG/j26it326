/**
 * M3 — Temporal Signal Fusion & Group Repayment Stats
 * ====================================================
 * Computes:
 * 1. Payment deterioration velocity directly from a loan's repayment_schedules.
 * 2. Group-level repayment_ratio, arrears_count, and arrears_ratio, persisted
 *    to `group_repayment_stats` (keyed by (group_id, period)).
 * 3. Cross-signal temporal fusion summary compatible with EWS fusion_summary JSON.
 */
import type { PrismaClient } from "../../../node_modules/.prisma/tenant-client/index.js"

export type SignalLevel = "LOW" | "MEDIUM" | "HIGH"

export type ScheduleSnapshot = {
  installmentNo: number
  dueDate: Date | string
  amountDue: number | { toNumber?: () => number }
  amountPaid: number | { toNumber?: () => number }
  status: string
}

export type PaymentVelocityResult = {
  level: SignalLevel
  velocitySlope: number // negative = deteriorating repayment ratio over time
  earlierRatio: number
  recentRatio: number
  dueInstallments: number
  overdueInstallments: number
}

export type GroupStatResult = {
  groupId: string
  period: Date
  repaymentRatio: number
  arrearsCount: number
  arrearsRatio: number
  activeLoanCount: number
}

export type TemporalFusionSummary = {
  paymentVelocity: SignalLevel
  socialDecay: SignalLevel
  correlation: SignalLevel
  status: "EARLY WARNING" | "WATCH" | "STABLE"
  velocitySlope: number
  recentPaymentRatio: number
  groupRepaymentRatio: number | null
  groupArrearsRatio: number | null
}

function toNum(v: unknown): number {
  if (typeof v === "number") return v
  if (v && typeof v === "object" && "toNumber" in v && typeof (v as { toNumber: () => number }).toNumber === "function") {
    return (v as { toNumber: () => number }).toNumber()
  }
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000
}

function clamp(n: number, lo = 0, hi = 1): number {
  return Math.max(lo, Math.min(hi, n))
}

/**
 * Computes payment deterioration velocity from a loan's chronological repayment schedules.
 * Compares payment fulfillment ratio in the earlier half of due installments against
 * the most recent half so sudden deceleration is detected before full default.
 */
export function computePaymentVelocity(
  schedules: ScheduleSnapshot[],
  referenceDate: Date = new Date()
): PaymentVelocityResult {
  const ref = new Date(referenceDate)
  ref.setHours(23, 59, 59, 999)

  const due = schedules
    .filter((s) => new Date(s.dueDate) <= ref)
    .sort((a, b) => a.installmentNo - b.installmentNo)

  if (due.length === 0) {
    return {
      level: "LOW",
      velocitySlope: 0,
      earlierRatio: 1,
      recentRatio: 1,
      dueInstallments: 0,
      overdueInstallments: 0,
    }
  }

  const ratios = due.map((s) => {
    const amtDue = toNum(s.amountDue)
    const amtPaid = toNum(s.amountPaid)
    return amtDue > 0 ? clamp(amtPaid / amtDue, 0, 1) : 1
  })

  const overdueInstallments = due.filter(
    (s, idx) => s.status === "overdue" || ratios[idx] < 0.999
  ).length

  let earlierRatio: number
  let recentRatio: number

  if (ratios.length === 1) {
    earlierRatio = 1
    recentRatio = ratios[0]
  } else {
    const split = Math.floor(ratios.length / 2)
    const earlier = ratios.slice(0, split)
    const recent = ratios.slice(split)
    earlierRatio = earlier.reduce((a, b) => a + b, 0) / earlier.length
    recentRatio = recent.reduce((a, b) => a + b, 0) / recent.length
  }

  // Negative slope means payment fulfillment is declining over time
  const velocitySlope = round4(recentRatio - earlierRatio)

  let level: SignalLevel = "LOW"
  if (velocitySlope <= -0.3 || recentRatio < 0.5 || overdueInstallments >= 2) {
    level = "HIGH"
  } else if (velocitySlope <= -0.1 || recentRatio < 0.85 || overdueInstallments === 1) {
    level = "MEDIUM"
  }

  return {
    level,
    velocitySlope,
    earlierRatio: round4(earlierRatio),
    recentRatio: round4(recentRatio),
    dueInstallments: due.length,
    overdueInstallments,
  }
}

/**
 * Combines individual payment velocity with peer-group repayment statistics
 * into a structured temporal signal fusion summary.
 */
export function fuseTemporalSignals(
  velocity: PaymentVelocityResult,
  groupStat: Pick<GroupStatResult, "repaymentRatio" | "arrearsRatio"> | null = null
): TemporalFusionSummary {
  let socialDecay: SignalLevel = "LOW"
  if (groupStat) {
    if (groupStat.arrearsRatio >= 0.25 || groupStat.repaymentRatio < 0.7) {
      socialDecay = "HIGH"
    } else if (groupStat.arrearsRatio >= 0.1 || groupStat.repaymentRatio < 0.88) {
      socialDecay = "MEDIUM"
    }
  }

  const levelScore: Record<SignalLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 }
  const vScore = levelScore[velocity.level]
  const sScore = levelScore[socialDecay]

  let correlation: SignalLevel = "LOW"
  if (vScore >= 2 && sScore >= 1) {
    correlation = "HIGH"
  } else if (vScore >= 1 && sScore >= 1) {
    correlation = "MEDIUM"
  } else if (vScore >= 2) {
    correlation = "MEDIUM"
  }

  let status: TemporalFusionSummary["status"] = "STABLE"
  if (vScore === 2 || (vScore >= 1 && sScore === 2)) {
    status = "EARLY WARNING"
  } else if (vScore === 1 || sScore >= 1) {
    status = "WATCH"
  }

  return {
    paymentVelocity: velocity.level,
    socialDecay,
    correlation,
    status,
    velocitySlope: velocity.velocitySlope,
    recentPaymentRatio: velocity.recentRatio,
    groupRepaymentRatio: groupStat ? round4(groupStat.repaymentRatio) : null,
    groupArrearsRatio: groupStat ? round4(groupStat.arrearsRatio) : null,
  }
}

/**
 * Computes current-period repayment statistics for every lending group from
 * live loans & repayment_schedules and upserts them into `group_repayment_stats`.
 */
export async function computeAndWriteGroupRepaymentStats(
  prisma: PrismaClient,
  referenceDate: Date = new Date()
): Promise<Map<string, GroupStatResult>> {
  const period = new Date(Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), 1))
  const cutoff = new Date(referenceDate)
  cutoff.setHours(23, 59, 59, 999)

  const groups = await prisma.lendingGroup.findMany({
    include: {
      loans: {
        where: { status: { in: ["active", "pending_disbursement"] } },
        include: {
          schedules: {
            where: { dueDate: { lte: cutoff } },
          },
        },
      },
    },
  })

  const statsMap = new Map<string, GroupStatResult>()

  for (const group of groups) {
    const activeLoanCount = group.loans.length
    let totalDue = 0
    let totalPaid = 0
    let arrearsCount = 0

    for (const loan of group.loans) {
      let loanHasArrears = false
      for (const s of loan.schedules) {
        const due = toNum(s.amountDue)
        const paid = toNum(s.amountPaid)
        totalDue += due
        totalPaid += Math.min(paid, due)
        if (s.status === "overdue" || (due > 0 && paid < due)) {
          loanHasArrears = true
        }
      }
      if (loanHasArrears) arrearsCount += 1
    }

    const repaymentRatio = totalDue > 0 ? round4(clamp(totalPaid / totalDue, 0, 1)) : 1
    const arrearsRatio = activeLoanCount > 0 ? round4(clamp(arrearsCount / activeLoanCount, 0, 1)) : 0

    await prisma.groupRepaymentStat.upsert({
      where: {
        groupId_period: {
          groupId: group.id,
          period,
        },
      },
      create: {
        groupId: group.id,
        period,
        repaymentRatio,
        arrearsCount,
        arrearsRatio,
      },
      update: {
        repaymentRatio,
        arrearsCount,
        arrearsRatio,
      },
    })

    statsMap.set(group.id, {
      groupId: group.id,
      period,
      repaymentRatio,
      arrearsCount,
      arrearsRatio,
      activeLoanCount,
    })
  }

  return statsMap
}
