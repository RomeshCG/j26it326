// Run from backend/:  npx tsx --test tests/m3-signal-fusion.test.ts
import test from "node:test"
import assert from "node:assert/strict"
import {
  computeAndWriteGroupRepaymentStats,
  computePaymentVelocity,
  fuseTemporalSignals,
} from "../src/lib/m3/signal-fusion.js"

const REF = new Date("2026-12-14T00:00:00Z")

test("computePaymentVelocity detects HIGH deterioration when recent installments drop off", () => {
  const schedules = [
    { installmentNo: 1, dueDate: "2026-08-14", amountDue: 10000, amountPaid: 10000, status: "paid" },
    { installmentNo: 2, dueDate: "2026-09-14", amountDue: 10000, amountPaid: 10000, status: "paid" },
    { installmentNo: 3, dueDate: "2026-10-14", amountDue: 10000, amountPaid: 4000, status: "partial" },
    { installmentNo: 4, dueDate: "2026-11-14", amountDue: 10000, amountPaid: 0, status: "overdue" },
  ]

  const res = computePaymentVelocity(schedules, REF)
  assert.equal(res.level, "HIGH")
  assert.equal(res.earlierRatio, 1)
  assert.equal(res.recentRatio, 0.2)
  assert.equal(res.velocitySlope, -0.8)
  assert.equal(res.overdueInstallments, 2)
})

test("computePaymentVelocity returns LOW for fully paid on-time schedules and ignores future rows", () => {
  const schedules = [
    { installmentNo: 1, dueDate: "2026-10-14", amountDue: 5000, amountPaid: 5000, status: "paid" },
    { installmentNo: 2, dueDate: "2026-11-14", amountDue: 5000, amountPaid: 5000, status: "paid" },
    { installmentNo: 3, dueDate: "2027-01-14", amountDue: 5000, amountPaid: 0, status: "pending" },
  ]

  const res = computePaymentVelocity(schedules, REF)
  assert.equal(res.level, "LOW")
  assert.equal(res.velocitySlope, 0)
  assert.equal(res.dueInstallments, 2)
  assert.equal(res.overdueInstallments, 0)
})

test("fuseTemporalSignals combines payment velocity and group social decay accurately", () => {
  const highVel = computePaymentVelocity(
    [
      { installmentNo: 1, dueDate: "2026-09-14", amountDue: 10000, amountPaid: 10000, status: "paid" },
      { installmentNo: 2, dueDate: "2026-11-14", amountDue: 10000, amountPaid: 0, status: "overdue" },
    ],
    REF
  )

  const earlyWarn = fuseTemporalSignals(highVel, { repaymentRatio: 0.62, arrearsRatio: 0.4 })
  assert.equal(earlyWarn.paymentVelocity, "HIGH")
  assert.equal(earlyWarn.socialDecay, "HIGH")
  assert.equal(earlyWarn.correlation, "HIGH")
  assert.equal(earlyWarn.status, "EARLY WARNING")

  const lowVel = computePaymentVelocity(
    [{ installmentNo: 1, dueDate: "2026-11-14", amountDue: 10000, amountPaid: 10000, status: "paid" }],
    REF
  )
  const stable = fuseTemporalSignals(lowVel, { repaymentRatio: 0.96, arrearsRatio: 0 })
  assert.equal(stable.status, "STABLE")
  assert.equal(stable.correlation, "LOW")
})

test("computeAndWriteGroupRepaymentStats computes group ratios and upserts group_repayment_stats", async () => {
  const upserts: any[] = []
  const mockPrisma: any = {
    lendingGroup: {
      findMany: async () => [
        {
          id: "grp-1",
          loans: [
            {
              id: "l1",
              schedules: [
                { dueDate: "2026-11-01", amountDue: 10000, amountPaid: 10000, status: "paid" },
              ],
            },
            {
              id: "l2",
              schedules: [
                { dueDate: "2026-11-01", amountDue: 10000, amountPaid: 5000, status: "overdue" },
              ],
            },
          ],
        },
      ],
    },
    groupRepaymentStat: {
      upsert: async (args: any) => {
        upserts.push(args)
        return args.create
      },
    },
  }

  const stats = await computeAndWriteGroupRepaymentStats(mockPrisma, REF)
  const g1 = stats.get("grp-1")
  assert.ok(g1)
  assert.equal(g1.repaymentRatio, 0.75) // 15000 / 20000
  assert.equal(g1.arrearsCount, 1)      // 1 of 2 loans in arrears
  assert.equal(g1.arrearsRatio, 0.5)
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0].where.groupId_period.groupId, "grp-1")
  assert.equal(upserts[0].where.groupId_period.period.toISOString(), "2026-12-01T00:00:00.000Z")
})
