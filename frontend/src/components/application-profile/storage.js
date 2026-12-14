import { fetchTenantBranches } from "@/lib/api"
import {
  createApplication as createApiApplication,
  createBorrower,
  createProduct,
  getApplications as getApiApplications,
  getBorrowers,
  getProducts,
  submitApplication as submitApiApplication,
} from "@/lib/m3-api"

import { createApplication } from "./constants"
import { buildDemoApplications } from "./demo-seeds"
import { createVehicleApplication } from "./vehicle/constants"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// In-memory session cache for in-progress multi-step wizard forms (API is source of truth)
let sessionCache = []

function readAll() {
  return sessionCache
}

function writeAll(applications) {
  sessionCache = applications
}

const DEMO_SYNC_FIELDS = ["status", "riskScore", "currentStep", "borrowerId", "loanType"]

function seedDemoApplications(existing) {
  const demos = buildDemoApplications()
  const byId = new Map(existing.map((app) => [app.id, app]))
  let changed = existing.length === 0

  for (const demo of demos) {
    const current = byId.get(demo.id)
    if (!current) {
      byId.set(demo.id, demo)
      changed = true
      continue
    }

    const synced = { ...current }
    let demoChanged = false
    for (const field of DEMO_SYNC_FIELDS) {
      if (current[field] !== demo[field]) {
        synced[field] = demo[field]
        demoChanged = true
      }
    }

    if (demoChanged) {
      byId.set(demo.id, synced)
      changed = true
    }
  }

  const merged = Array.from(byId.values())
  if (changed) {
    writeAll(merged)
  }

  return merged
}

export function listApplications() {
  return seedDemoApplications(readAll())
}

export function getApplication(id) {
  return listApplications().find((app) => app.id === id || app.uuid === id) ?? null
}

export function saveApplication(application) {
  const apps = listApplications()
  const index = apps.findIndex((app) => app.id === application.id)
  const next = {
    ...application,
    updatedAt: new Date().toISOString(),
  }

  if (index >= 0) {
    apps[index] = next
  } else {
    apps.unshift(next)
  }

  writeAll(apps)
  return next
}

export function createAndSaveApplication(loanType, applicantType) {
  const application =
    loanType === "hire-purchase"
      ? createVehicleApplication(loanType)
      : createApplication(loanType, applicantType)
  return saveApplication(application)
}

export function getApplicationByBorrowerId(borrowerId) {
  return listApplications().find((app) => app.borrowerId === borrowerId) ?? null
}

// ── Live M3 Backend API persistence ───────────────────────────────────────────

function unwrapList(value) {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.data)) return value.data
  return []
}

async function resolveBranchId(preferredName) {
  const branchRes = await fetchTenantBranches()
  const list = unwrapList(branchRes?.data ?? branchRes)
  if (!list.length) {
    throw new Error("No active branch found in tenant DB")
  }
  const target = String(preferredName || "").toLowerCase()
  if (target) {
    const match = list.find((b) => String(b.name || "").toLowerCase().includes(target.split(" ")[0]))
    if (match?.id) return match.id
  }
  return (list.find((b) => b.isActive !== false) || list[0]).id
}

async function resolveProductId(loanType) {
  const existing = unwrapList(await getProducts())
  if (existing.length) return existing[0].id
  const created = await createProduct({
    code: `${String(loanType || "CONS").slice(0, 4).toUpperCase()}-${Date.now().toString().slice(-5)}`,
    name: loanType === "hire-purchase" ? "Hire Purchase Vehicle Loan" : "Consumer Loan",
    productCategory: loanType === "hire-purchase" ? "Vehicle" : "Consumer",
    defaultInterestRate: 18,
    minAmount: 10000,
    maxAmount: 2000000,
    minTermMonths: 3,
    maxTermMonths: 60,
  })
  return created.id
}

async function resolveBorrowerId(form, branchId) {
  const nic = String(form?.nic || form?.businessRegNo || "").trim()
  if (nic) {
    const found = unwrapList(await getBorrowers({ search: nic }))
    const hit = found.find((b) => String(b.nicNumber || "").toLowerCase() === nic.toLowerCase())
    if (hit?.id) return hit.id
  }
  const created = await createBorrower({
    branchId,
    fullName: form?.fullName?.trim() || "Draft Applicant",
    nicNumber: nic || `DRAFT-${Date.now()}`,
    contactNumber: form?.phoneMobile || form?.contactNo || undefined,
    district: form?.district || form?.branch || undefined,
    occupation: form?.occupation || undefined,
    monthlyIncome: form?.monthlyIncome ? Number(form.monthlyIncome) : undefined,
  })
  return created.id
}

/**
 * Persists a wizard application draft to PostgreSQL via POST /api/m3/applications.
 * Returns the updated application with real server UUID (`uuid` / `serverApplicationId`).
 */
export async function saveApplicationToApi(application) {
  const form = application?.form || {}
  const amount = Number(form.loanAmount || form.financeAmount || 0)
  const termMonths = Math.max(1, Number(form.terms || form.repaymentPeriod || form.tenure) || 12)

  if (!amount || amount <= 0) {
    return saveApplication(application)
  }

  let serverApplicationId = UUID_RE.test(String(application.uuid || ""))
    ? application.uuid
    : null
  let serverBorrowerId = UUID_RE.test(String(application.serverBorrowerId || ""))
    ? application.serverBorrowerId
    : null

  if (!serverApplicationId) {
    const branchId = await resolveBranchId(form.branch || form.assignedBranch || form.district)
    const productId = await resolveProductId(application.loanType)
    serverBorrowerId = serverBorrowerId || (await resolveBorrowerId(form, branchId))

    const created = await createApiApplication({
      branchId,
      productId,
      applicationType: form.applicantType === "group" ? "group" : "individual",
      borrowerId: serverBorrowerId,
      requestedAmount: amount,
      requestedTermMonths: termMonths,
      purpose: form.facilityType || form.productCode || application.loanType || "Consumer loan",
      purposeDetail: form.purpose || undefined,
    })
    serverApplicationId = created?.id || null
  }

  return saveApplication({
    ...application,
    uuid: serverApplicationId || application.uuid,
    serverApplicationId,
    serverBorrowerId,
  })
}

/**
 * Ensures the application exists in M3 DB and submits it via
 * POST /api/m3/applications/:id/submit for Branch Manager review.
 */
export async function submitApplicationToApi(application) {
  const persisted = await saveApplicationToApi(application)
  const serverId = persisted.serverApplicationId || persisted.uuid
  if (!serverId || !UUID_RE.test(String(serverId))) {
    throw new Error("Application could not be persisted to the M3 API before submission.")
  }

  await submitApiApplication(serverId)

  return saveApplication({
    ...persisted,
    status: "submitted",
  })
}

export async function fetchApplicationsFromApi(params = {}) {
  return unwrapList(await getApiApplications(params))
}
