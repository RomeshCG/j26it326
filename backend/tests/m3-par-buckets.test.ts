// Run from backend/:  npx tsx --test tests/m3-par-buckets.test.ts
import test from "node:test"
import assert from "node:assert/strict"
import { computePar, getParSummary } from "../src/lib/m3/par-computer.js"

function daysAgo(days: number): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - days)
  return d
}

function daysAhead(days: number): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + days)
  return d
}

test("computePar classifies loans into current, PAR1, PAR30, and PAR90 buckets", async () => {
  const persisted: any[] = []
  const mockLoans = [
    {
      id: "loan-current",
      status: "active",
      schedules: [{ dueDate: daysAhead(10), principalDue: 10000, status: "pending" }],
    },
    {
      id: "loan-par1",
      status: "active",
      schedules: [{ dueDate: daysAgo(15), principalDue: 20000, status: "overdue" }],
    },
    {
      id: "loan-par30",
      status: "active",
      schedules: [
        { dueDate: daysAgo(45), principalDue: 30000, status: "overdue" },
        { dueDate: daysAgo(15), principalDue: 10000, status: "overdue" },
      ],
    },
    {
      id: "loan-par90",
      status: "active",
      schedules: [{ dueDate: daysAgo(120), principalDue: 40000, status: "overdue" }],
    },
  ]

  const mockPrisma: any = {
    loan: {
      findMany: async () => mockLoans,
    },
    parStatus: {
      create: async ({ data }: any) => {
        persisted.push(data)
        return data
      },
    },
  }

  const summary = await computePar(mockPrisma)

  assert.equal(summary.computed, 4)
  assert.deepEqual(summary.byBucket, {
    current: 1,
    PAR1: 1,
    PAR30: 1,
    PAR90: 1,
  })
  // Total overdue outstanding = 20000 (PAR1) + 40000 (PAR30) + 40000 (PAR90) = 100000
  // PAR30+ outstanding = 80000 -> ratio = 0.8
  assert.equal(summary.par30Ratio, 0.8)
  assert.equal(persisted.length, 4)
  assert.equal(persisted.find((r) => r.loanId === "loan-current").parBucket, "current")
  assert.equal(persisted.find((r) => r.loanId === "loan-par1").parBucket, "PAR1")
  assert.equal(persisted.find((r) => r.loanId === "loan-par30").parBucket, "PAR30")
  assert.equal(persisted.find((r) => r.loanId === "loan-par90").parBucket, "PAR90")
})

test("computePar returns zeroed summary when there are no active loans", async () => {
  const mockPrisma: any = {
    loan: { findMany: async () => [] },
    parStatus: { create: async () => { throw new Error("should not be called") } },
  }

  const summary = await computePar(mockPrisma)
  assert.equal(summary.computed, 0)
  assert.equal(summary.par30Ratio, 0)
  assert.deepEqual(summary.byBucket, { current: 0, PAR1: 0, PAR30: 0, PAR90: 0 })
})

test("getParSummary aggregates latest computedAt run and handles empty table", async () => {
  const emptyPrisma: any = {
    parStatus: { findFirst: async () => null },
  }
  const empty = await getParSummary(emptyPrisma)
  assert.equal(empty.computed, 0)
  assert.equal(empty.par30Ratio, 0)

  const runTime = new Date("2026-12-14T00:00:00Z")
  const populatedPrisma: any = {
    parStatus: {
      findFirst: async () => ({ computedAt: runTime }),
      findMany: async () => [
        { parBucket: "current", outstandingPrincipal: 0 },
        { parBucket: "PAR1", outstandingPrincipal: 25000 },
        { parBucket: "PAR30", outstandingPrincipal: 50000 },
        { parBucket: "PAR90", outstandingPrincipal: 25000 },
      ],
    },
  }
  const summary = await getParSummary(populatedPrisma)
  assert.equal(summary.computed, 4)
  assert.deepEqual(summary.byBucket, { current: 1, PAR1: 1, PAR30: 1, PAR90: 1 })
  assert.equal(summary.par30Ratio, 0.75)
  assert.equal(summary.computedAt.toISOString(), runTime.toISOString())
})
