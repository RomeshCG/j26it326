// Run from backend/:  npx tsx --test tests/m3-lifecycle.test.ts
import test from "node:test"
import assert from "node:assert/strict"
import { generateSchedule } from "../src/lib/m3/schedule-generator.js"
import { applicationsRouter } from "../src/routes/m3/applications.js"
import { loansRouter } from "../src/routes/m3/loans.js"

function findRouteHandler(router: any, method: string, path: string) {
  const layer = router.stack.find(
    (l: any) => l.route && l.route.path === path && l.route.methods[method.toLowerCase()]
  )
  assert.ok(layer, `Route ${method.toUpperCase()} ${path} not found`)
  return layer.route.stack[layer.route.stack.length - 1].handle
}

async function invokeHandler(
  handler: any,
  {
    body = {},
    params = {},
    query = {},
    role = "branch_manager",
    tenantPrisma,
  }: {
    body?: any
    params?: any
    query?: any
    role?: string
    tenantPrisma: any
  }
) {
  let statusCode = 200
  let payload: any
  const req: any = {
    body,
    params,
    query,
    headers: {},
    user: { userId: "00000000-0000-4000-8000-000000000010", role, institutionId: "inst-1" },
    auth: { userId: "00000000-0000-4000-8000-000000000010", role },
    tenantPrisma,
  }
  const res: any = {
    status(code: number) {
      statusCode = code
      return res
    },
    json(data: any) {
      payload = data
      return res
    },
  }
  await handler(req, res)
  return { status: statusCode, json: payload }
}

test("generateSchedule (flat) amortizes exact principal with no rounding drift", () => {
  const rows = generateSchedule({
    principal: 100000,
    annualInterestRate: 0.24,
    termMonths: 12,
    firstDueDate: new Date("2026-01-31T00:00:00Z"),
    method: "flat",
  })

  assert.equal(rows.length, 12)
  const totalPrincipal = Math.round(rows.reduce((s, r) => s + r.principalDue, 0) * 100) / 100
  assert.equal(totalPrincipal, 100000)

  for (const row of rows) {
    assert.equal(Math.round((row.principalDue + row.interestDue) * 100) / 100, row.amountDue)
  }

  // Month-end snapping: Jan 31 -> Feb 28 (2026 is non-leap)
  assert.equal(rows[1].dueDate.getUTCMonth(), 1)
  assert.equal(rows[1].dueDate.getUTCDate(), 28)
})

test("generateSchedule (declining) reduces interest monotonically and rejects invalid inputs", () => {
  const rows = generateSchedule({
    principal: 60000,
    annualInterestRate: 0.18,
    termMonths: 6,
    firstDueDate: new Date("2026-02-01T00:00:00Z"),
    method: "declining",
  })

  assert.equal(rows.length, 6)
  assert.ok(rows[0].interestDue > rows[5].interestDue)
  const totalPrincipal = Math.round(rows.reduce((s, r) => s + r.principalDue, 0) * 100) / 100
  assert.equal(totalPrincipal, 60000)

  assert.throws(() =>
    generateSchedule({ principal: 0, annualInterestRate: 0.18, termMonths: 6, firstDueDate: new Date() })
  )
  assert.throws(() =>
    generateSchedule({ principal: 10000, annualInterestRate: 0.18, termMonths: 0, firstDueDate: new Date() })
  )
})

test("application lifecycle: submit transitions draft -> submitted and rejects non-draft", async () => {
  const submitHandler = findRouteHandler(applicationsRouter, "post", "/:id/submit")
  const appId = "11111111-1111-4111-8111-111111111111"

  let currentStatus = "draft"
  const tenantPrisma: any = {
    loanApplication: {
      findUnique: async () => ({ id: appId, status: currentStatus }),
      update: async ({ data }: any) => {
        currentStatus = data.status
        return { id: appId, status: currentStatus }
      },
    },
  }

  const ok = await invokeHandler(submitHandler, { params: { id: appId }, tenantPrisma })
  assert.equal(ok.status, 200)
  assert.equal(ok.json.data.status, "submitted")

  const conflict = await invokeHandler(submitHandler, { params: { id: appId }, tenantPrisma })
  assert.equal(conflict.status, 409)
})

test("application lifecycle: approve creates pending_disbursement loan + schedules", async () => {
  const approveHandler = findRouteHandler(applicationsRouter, "post", "/:id/approve")
  const appId = "22222222-2222-4222-8222-222222222222"
  let createdSchedules: any[] = []
  let createdLoan: any = null

  const tenantPrisma: any = {
    loanApplication: {
      findUnique: async () => ({
        id: appId,
        status: "submitted",
        branchId: "branch-1",
        productId: "prod-1",
        borrowerId: "borr-1",
        groupId: null,
        requestedAmount: 50000,
        requestedTermMonths: 6,
        product: { defaultInterestRate: 24, minTermMonths: 6 },
        borrower: { id: "borr-1" },
      }),
    },
    $transaction: async (fn: any) =>
      fn({
        loanApplication: {
          update: async ({ data }: any) => ({ id: appId, ...data }),
        },
        loan: {
          create: async ({ data }: any) => {
            createdLoan = { id: "loan-1", ...data }
            return createdLoan
          },
        },
        repaymentSchedule: {
          createMany: async ({ data }: any) => {
            createdSchedules = data
            return { count: data.length }
          },
        },
      }),
  }

  const res = await invokeHandler(approveHandler, {
    params: { id: appId },
    body: { approvedAmount: 50000, termMonths: 6, scheduleMethod: "flat" },
    tenantPrisma,
  })

  assert.equal(res.status, 200)
  assert.equal(createdLoan.status, "pending_disbursement")
  assert.equal(createdSchedules.length, 6)
  assert.equal(res.json.data.scheduleCount, 6)
})

test("loan lifecycle: disburse transitions pending_disbursement -> active and rejects already active", async () => {
  const disburseHandler = findRouteHandler(loansRouter, "post", "/:id/disburse")
  const loanId = "33333333-3333-4333-8333-333333333333"
  let loanStatus = "pending_disbursement"

  const tenantPrisma: any = {
    loan: {
      findUnique: async () => ({
        id: loanId,
        status: loanStatus,
        principal: 50000,
        branchId: "branch-1",
        borrowerId: "borr-1",
      }),
    },
    $transaction: async (fn: any) =>
      fn({
        disbursement: {
          create: async ({ data }: any) => ({ id: "disb-1", ...data }),
        },
        loan: {
          update: async ({ data }: any) => {
            loanStatus = data.status
            return { id: loanId, status: loanStatus }
          },
        },
      }),
  }

  const ok = await invokeHandler(disburseHandler, {
    params: { id: loanId },
    body: { amount: 50000, method: "cash", referenceNumber: "TRX-001" },
    tenantPrisma,
  })
  assert.equal(ok.status, 201)
  assert.equal(ok.json.data.loan.status, "active")

  const alreadyActive = await invokeHandler(disburseHandler, {
    params: { id: loanId },
    body: { amount: 50000, method: "cash" },
    tenantPrisma,
  })
  assert.equal(alreadyActive.status, 409)
})
