// Run from backend/:  npx tsx --test tests/risk-route.test.ts
// Calls the handler directly (auth/RBAC are covered by verify-auth-rbac.ts); the model service is mocked.
import test from "node:test"
import assert from "node:assert/strict"
import {
  assessHandler, decisionHandler, officerProfileHandler, relianceProfile, studyCasesHandler, studyDecisionHandler,
} from "../src/routes/risk.js"

const FEATURES = {
  contract_amount: 50000, interest_amount: 20000, installment: 1950, tenure: 36,
  branch: "Kandy", product_category: "Micro Loan", product_type: "Weekly", product: "SASIRI LOAN 01",
}
const MODEL_OUT = {
  overdue_prob: 0.42, risk_band: "medium", model_version: "m1-overdue-xgb-v2",
  top_factors: [{ feature: "branch", value: "Kandy", shap_logodds: 0.3, direction: "increases_risk" }],
  unseen_categories: [],
}

function call(
  body: unknown,
  opts: { create?: (a: any) => Promise<{ id: string }>; appExists?: boolean } = {},
) {
  const req: any = {
    body,
    user: { userId: "u1", role: "loan_officer", institutionId: "i1" },
    tenantPrisma: {
      loanApplication: { findUnique: async () => (opts.appExists === false ? null : { id: "app" }) },
      riskAssessment: { create: opts.create ?? (async () => ({ id: "a1" })) },
    },
  }
  let status = 200, json: any
  const res: any = { status(c: number) { status = c; return res }, json(j: unknown) { json = j; return res } }
  return assessHandler(req, res).then(() => ({ status, json }))
}

const realFetch = globalThis.fetch
const mockModel = (ok: boolean) => { globalThis.fetch = (async () => ok ? new Response(JSON.stringify(MODEL_OUT)) : Promise.reject(new Error("down"))) as any }
test.afterEach(() => { globalThis.fetch = realFetch })

test("valid input returns score and maps recommendation", async () => {
  mockModel(true)
  const r = await call({ features: FEATURES })
  assert.equal(r.status, 200)
  assert.equal(r.json.risk_pct, 42)
  assert.equal(r.json.recommendation, "review")
  assert.deepEqual(r.json.borrower_fields_ignored, [])
})

test("unseen branch/product never auto-approves or rejects", async () => {
  const low = { ...MODEL_OUT, overdue_prob: 0.1, risk_band: "low", unseen_categories: ["branch"] }
  globalThis.fetch = (async () => new Response(JSON.stringify(low))) as any
  const r = await call({ features: { ...FEATURES, branch: "Colombo Head Office" } })
  assert.equal(r.json.recommendation, "review")
  assert.equal(r.json.reliability, "reduced")
})

test("borrower fields are accepted and reported as ignored by v2", async () => {
  mockModel(true)
  const r = await call({ features: { ...FEATURES, monthly_income: 60000, occupation: "Trader" } })
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.borrower_fields_ignored, ["monthly_income", "occupation"])
})

test("400 on bad input", async () => {
  mockModel(true)
  assert.equal((await call({ features: { ...FEATURES, contract_amount: -1 } })).status, 400)
  assert.equal((await call({ features: { ...FEATURES, borrower_age: 5 } })).status, 400)
  assert.equal((await call({ features: FEATURES, persist: true })).status, 400) // needs loanApplicationId
})

test("503 when model service is down", async () => {
  mockModel(false)
  assert.equal((await call({ features: FEATURES })).status, 503)
})

test("persist returns assessmentId; DB error gives generic 500", async () => {
  mockModel(true)
  const id = "6f1c5c0e-1f0a-4b7e-9d53-2a3d3c9e7b11"
  const ok = await call({ features: FEATURES, persist: true, loanApplicationId: id })
  assert.equal(ok.json.assessmentId, "a1")
  const bad = await call({ features: FEATURES, persist: true, loanApplicationId: id },
    { create: async () => { throw new Error("secret db detail") } })
  assert.equal(bad.status, 500)
  assert.ok(!JSON.stringify(bad.json).includes("secret"))
})

test("persist refuses an application id that does not exist (no orphan assessments)", async () => {
  mockModel(true)
  let created = false
  const r = await call(
    { features: FEATURES, persist: true, loanApplicationId: "6f1c5c0e-1f0a-4b7e-9d53-2a3d3c9e7b11" },
    { appExists: false, create: async () => { created = true; return { id: "a1" } } },
  )
  assert.equal(r.status, 404)
  assert.equal(created, false)
})

const AID = "6f1c5c0e-1f0a-4b7e-9d53-2a3d3c9e7b11"
function decide(body: unknown, found = true) {
  const calls: any = { log: null, upsert: null }
  const req: any = {
    body,
    user: { userId: "u1", role: "loan_officer", institutionId: "i1" },
    tenantPrisma: {
      riskAssessment: { findUnique: async () => (found ? { recommendation: "reject" } : null) },
      decisionLog: { create: async (a: any) => { calls.log = a.data; return { id: "d1", createdAt: "now" } } },
      relianceProfile: { upsert: async (a: any) => { calls.upsert = a; return {} } },
    },
  }
  let status = 200, json: any
  const res: any = { status(c: number) { status = c; return res }, json(j: unknown) { json = j; return res } }
  return decisionHandler(req, res).then(() => ({ status, json, calls }))
}

test("decision: accept logs the stored AI recommendation, no reliance change", async () => {
  const r = await decide({ assessmentId: AID, decision: "accept" })
  assert.equal(r.status, 201)
  assert.equal(r.calls.log.userId, "u1")
  assert.equal(r.calls.log.aiRecommendation, "reject")
  assert.equal(r.calls.upsert, null)
})

test("decision: override needs reasoning; live decisions never touch the reliance profile", async () => {
  assert.equal((await decide({ assessmentId: AID, decision: "override" })).status, 400)
  const r = await decide({ assessmentId: AID, decision: "override", reasoning: "known good client" })
  assert.equal(r.status, 201)
  assert.equal(r.calls.upsert, null)
})

test("decision: 400 on bad body, 404 on unknown assessment", async () => {
  assert.equal((await decide({ assessmentId: "x", decision: "accept" })).status, 400)
  assert.equal((await decide({ assessmentId: AID, decision: "maybe" })).status, 400)
  assert.equal((await decide({ assessmentId: AID, decision: "accept" }, false)).status, 404)
})

// ---- reliance study ----
const ans = (decision: string, aiCorrect: boolean, n = 1) => Array.from({ length: n }, () => ({ decision, aiCorrect }))

test("reliance: the four decision types and the status they lead to", () => {
  const over = relianceProfile([...ans("accept", true, 4), ...ans("accept", false, 2), ...ans("override", false, 1)])
  assert.deepEqual(over.counts, { correctFollow: 4, incorrectFollow: 2, correctOverride: 1, unnecessaryOverride: 0 })
  assert.equal(over.status, "OVER-RELIANT")
  assert.equal(over.explanationStyle, "high-reliance")
  const under = relianceProfile([...ans("accept", true, 3), ...ans("override", true, 2), ...ans("override", false, 2)])
  assert.equal(under.status, "UNDER-RELIANT")
  const good = relianceProfile([...ans("accept", true, 5), ...ans("override", false, 2)])
  assert.equal(good.status, "WELL-CALIBRATED")
  assert.equal(relianceProfile(ans("accept", false, 3)).status, "INSUFFICIENT-DATA")
})

const CASE_ID = "11111111-1111-4111-8111-111111111111"
function study(handler: (req: any, res: any) => Promise<void>, body: unknown, db: { logs?: any[]; cases?: any[] } = {}) {
  const logs = db.logs ?? []
  const cases = db.cases ?? [{ id: CASE_ID, caseNo: 1, recommendation: "approve", aiCorrect: false, overdueProb: "0.1200" }]
  const calls: any = { upsert: null, select: null }
  const req: any = {
    body,
    user: { userId: "u1", role: "loan_officer", institutionId: "i1" },
    tenantPrisma: {
      studyCase: {
        findUnique: async (a: any) => cases.find((c) => c.id === a.where.id) ?? null,
        findMany: async (a: any) => {
          if (a.where) return cases.filter((c) => a.where.id.in.includes(c.id))
          calls.select = a.select
          return cases
        },
        count: async () => cases.length,
      },
      decisionLog: {
        findFirst: async (a: any) => logs.find((l) => l.referenceId === a.where.referenceId) ?? null,
        findMany: async () => logs,
        create: async (a: any) => {
          logs.push({ referenceId: a.data.referenceId, humanDecision: a.data.humanDecision })
          return { id: "d1" }
        },
      },
      relianceProfile: { upsert: async (a: any) => { calls.upsert = a; return {} } },
    },
  }
  let status = 200, json: any
  const res: any = { status(c: number) { status = c; return res }, json(j: unknown) { json = j; return res } }
  return handler(req, res).then(() => ({ status, json, calls }))
}

test("study cases never select the outcome for the officer's screen", async () => {
  const r = await study(studyCasesHandler, undefined)
  assert.equal(r.status, 200)
  assert.ok(!("actualOverdue" in r.calls.select) && !("aiCorrect" in r.calls.select))
  assert.equal(r.json.cases[0].overdueProb, 0.12)
})

test("study decision: scores into reliance_profiles, reveals nothing, rejects repeats", async () => {
  const logs: any[] = []
  const r = await study(studyDecisionHandler, { caseId: CASE_ID, decision: "accept" }, { logs })
  assert.equal(r.status, 201)
  assert.deepEqual(Object.keys(r.json).sort(), ["answered", "decisionId", "ok"])
  assert.equal(r.calls.upsert.create.incorrectFollowCount, 1) // the AI was wrong here and was followed
  assert.equal((await study(studyDecisionHandler, { caseId: CASE_ID, decision: "accept" }, { logs })).status, 409)
  assert.equal((await study(studyDecisionHandler, { caseId: CASE_ID, decision: "override" })).status, 400)
  const unknown = "22222222-2222-4222-8222-222222222222"
  assert.equal((await study(studyDecisionHandler, { caseId: unknown, decision: "accept" })).status, 404)
})

test("officer profile hides counts until every case is answered", async () => {
  const half = await study(officerProfileHandler, undefined, { cases: [{ id: CASE_ID, aiCorrect: false }, { id: "x", aiCorrect: true }] })
  assert.equal(half.json.counts, null)
  assert.equal(half.json.status, "INSUFFICIENT-DATA")
  const done = await study(officerProfileHandler, undefined, {
    logs: [{ referenceId: CASE_ID, humanDecision: "accept" }],
    cases: [{ id: CASE_ID, aiCorrect: false }],
  })
  assert.equal(done.json.complete, true)
  assert.equal(done.json.counts.incorrectFollow, 1)
})
