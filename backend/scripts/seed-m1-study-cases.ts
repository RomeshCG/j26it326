/**
 * Seeds the M1 reliance-study case bank into the DEFAULT tenant DB (TENANT_DATABASE_URL).
 * Build the cases first (from ml/):  python m1_credit_risk/scripts/build_case_bank.py
 *
 *   npx tsx scripts/seed-m1-study-cases.ts
 *
 * Re-runnable: upserts by case_no. Only touches study_cases.
 */
import "dotenv/config"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { defaultTenantPrisma as prisma } from "../src/lib/prisma-tenant.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const FILE = path.resolve(here, "../../ml/m1_credit_risk/artifacts/study_cases.json")

type Case = {
  case_no: number
  features: Record<string, unknown>
  overdue_prob: number
  risk_band: string
  recommendation: string
  top_factors: unknown[]
  actual_overdue: boolean
  ai_correct: boolean
  model_version: string
}

async function main() {
  if (!fs.existsSync(FILE)) throw new Error(`Missing ${FILE}; run build_case_bank.py first`)
  const { cases } = JSON.parse(fs.readFileSync(FILE, "utf8")) as { cases: Case[] }
  for (const c of cases) {
    const data = {
      features: c.features as object,
      overdueProb: c.overdue_prob,
      riskBand: c.risk_band,
      recommendation: c.recommendation,
      topFactors: c.top_factors as object,
      actualOverdue: c.actual_overdue,
      aiCorrect: c.ai_correct,
      modelVersion: c.model_version,
    }
    await prisma.studyCase.upsert({ where: { caseNo: c.case_no }, create: { caseNo: c.case_no, ...data }, update: data })
  }
  console.log(`Seeded ${cases.length} study cases (${cases.filter((c) => !c.ai_correct).length} where the AI is wrong)`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
