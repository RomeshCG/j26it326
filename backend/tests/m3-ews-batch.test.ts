// Run from backend/:  npx tsx --test tests/m3-ews-batch.test.ts
import test from "node:test"
import assert from "node:assert/strict"
import { ewsRouter } from "../src/routes/m3/ews.js"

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
    user: { userId: "00000000-0000-4000-8000-000000000020", role, institutionId: "inst-1" },
    auth: { userId: "00000000-0000-4000-8000-000000000020", role },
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

const realFetch = globalThis.fetch
const originalMlUrl = process.env.M3_ML_SERVICE_URL

test.afterEach(() => {
  globalThis.fetch = realFetch
  if (originalMlUrl === undefined) {
    delete process.env.M3_ML_SERVICE_URL
  } else {
    process.env.M3_ML_SERVICE_URL = originalMlUrl
  }
})

test("POST /batch-score runs PAR fallback when M3_ML_SERVICE_URL is unset and creates scores + alerts", async () => {
  delete process.env.M3_ML_SERVICE_URL
  const batchHandler = findRouteHandler(ewsRouter, "post", "/batch-score")

  const createdScores: any[] = []
  const createdAlerts: any[] = []
  const pastDue45 = new Date()
  pastDue45.setDate(pastDue45.getDate() - 45)
  const pastDue100 = new Date()
  pastDue100.setDate(pastDue100.getDate() - 100)

  const tenantPrisma: any = {
    loan: {
      findMany: async () => [
        {
          id: "loan-30",
          status: "active",
          schedules: [{ dueDate: pastDue45, principalDue: 30000, status: "overdue" }],
        },
        {
          id: "loan-90",
          status: "active",
          schedules: [{ dueDate: pastDue100, principalDue: 50000, status: "overdue" }],
        },
      ],
    },
    lendingGroup: {
      findMany: async () => [],
    },
    groupRepaymentStat: {
      upsert: async () => ({}),
    },
    parStatus: {
      create: async ({ data }: any) => data,
      findMany: async () => [
        {
          parBucket: "PAR30",
          daysPastDue: 45,
          loan: { id: "loan-30", borrowerId: "borr-30", groupId: null, principal: 30000 },
        },
        {
          parBucket: "PAR90",
          daysPastDue: 100,
          loan: { id: "loan-90", borrowerId: "borr-90", groupId: null, principal: 50000 },
        },
      ],
    },
    ewsScore: {
      create: async ({ data }: any) => {
        const row = { id: `score-${createdScores.length + 1}`, ...data }
        createdScores.push(row)
        return row
      },
    },
    borrower: {
      findUnique: async ({ where }: any) => ({ id: where.id, branchId: "branch-1" }),
    },
    ewsAlert: {
      create: async ({ data }: any) => {
        const row = { id: `alert-${createdAlerts.length + 1}`, ...data }
        createdAlerts.push(row)
        return row
      },
    },
  }

  const res = await invokeHandler(batchHandler, { tenantPrisma })
  assert.equal(res.status, 200)
  assert.equal(res.json.source, "rule_based_par_fallback")
  assert.equal(res.json.data.alertsCreated, 2)
  assert.equal(createdScores.length, 2)
  assert.equal(createdScores[0].riskBand, "watch")
  assert.equal(createdScores[1].riskBand, "high")
  assert.equal(createdAlerts.length, 2)
})

test("POST /batch-score proxies to live ML service when M3_ML_SERVICE_URL is set and handles 502 on failure", async () => {
  process.env.M3_ML_SERVICE_URL = "http://ml.local:8003"
  const batchHandler = findRouteHandler(ewsRouter, "post", "/batch-score")

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ scored: 42, alertsCreated: 5 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })) as any

  const ok = await invokeHandler(batchHandler, { tenantPrisma: {} })
  assert.equal(ok.status, 200)
  assert.equal(ok.json.source, "ml_live")
  assert.equal(ok.json.data.scored, 42)

  globalThis.fetch = (async () => new Response("err", { status: 500 })) as any
  const bad = await invokeHandler(batchHandler, { tenantPrisma: {} })
  assert.equal(bad.status, 502)
})

test("POST /alerts/:id/interventions validates UUID, actionTaken, and fixed outcome enum", async () => {
  const intHandler = findRouteHandler(ewsRouter, "post", "/alerts/:id/interventions")

  const badId = await invokeHandler(intHandler, {
    params: { id: "not-a-uuid" },
    body: { actionTaken: "call", outcome: "promise" },
    tenantPrisma: {},
  })
  assert.equal(badId.status, 400)

  const missingAction = await invokeHandler(intHandler, {
    params: { id: "44444444-4444-4444-8444-444444444444" },
    body: { actionTaken: "", outcome: "cured" },
    tenantPrisma: {},
  })
  assert.equal(missingAction.status, 400)

  const badOutcome = await invokeHandler(intHandler, {
    params: { id: "44444444-4444-4444-8444-444444444444" },
    body: { actionTaken: "call", outcome: "free text not allowed" },
    tenantPrisma: {},
  })
  assert.equal(badOutcome.status, 400)
})
