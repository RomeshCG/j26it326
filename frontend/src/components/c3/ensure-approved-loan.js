/**
 * M3 Application submission & approval verification helpers.
 *
 * Maker-checker rule: loan officers submit applications for Branch Manager
 * review; disbursement MUST NEVER auto-approve an application.
 */

import { fetchTenantBranches } from "@/lib/api"
import {
  createApplication,
  createBorrower,
  createProduct,
  getBorrowers,
  getLoans,
  getProducts,
  submitApplication,
} from "@/lib/m3-api"

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function unwrapList(value) {
  if (Array.isArray(value)) return value
  if (Array.isArray(value?.data)) return value.data
  return []
}

function pickBranch(branches, preferredName) {
  const list = unwrapList(branches)
  if (!list.length) return null
  const name = String(preferredName || "").toLowerCase()
  if (name && name !== "—" && name !== "-") {
    const match = list.find((b) => String(b.name || "").toLowerCase().includes(name.split(" ")[0]))
    if (match) return match
  }
  return list.find((b) => b.isActive !== false) || list[0]
}

async function ensureProduct() {
  const existing = unwrapList(await getProducts())
  if (existing.length) return existing[0]

  return createProduct({
    code: `CONS-${Date.now().toString().slice(-6)}`,
    name: "Consumer loan",
    productCategory: "Consumer",
    defaultInterestRate: 18,
    minAmount: 10000,
    maxAmount: 500000,
    minTermMonths: 3,
    maxTermMonths: 36,
  })
}

async function ensureBranchOrThrow(preferredName) {
  const branchRes = await fetchTenantBranches()
  const branch = pickBranch(branchRes?.data ?? branchRes, preferredName)
  if (branch?.id) return branch
  throw new Error(
    "No branch found in tenant DB. From backend/ run: npm run seed:ruwani  (creates Colombo Head Office + Ruwani)"
  )
}

async function ensureBorrower(app, branchId) {
  const nic = String(app.nic || "").trim()
  if (nic && nic !== "—") {
    const found = unwrapList(await getBorrowers({ search: nic }))
    const hit = found.find(
      (b) => String(b.nicNumber || "").toLowerCase() === nic.toLowerCase()
    )
    if (hit) return hit
  }

  return createBorrower({
    branchId,
    fullName: app.fullName || "Unnamed borrower",
    nicNumber: nic && nic !== "—" ? nic : `TEMP-${Date.now()}`,
    contactNumber: app.phone || app.contactNo || undefined,
    district: app.district && app.district !== "—" ? app.district : undefined,
    occupation: app.occupation || undefined,
    monthlyIncome: app.monthlyIncome ? Number(app.monthlyIncome) : undefined,
  })
}

/**
 * Persists borrower + application in M3 DB and submits it for Branch Manager
 * approval. Does NOT approve the application.
 */
export async function submitApplicationForApproval(app) {
  const amount = Number(app.amount)
  if (!amount || amount <= 0) {
    throw new Error("Loan amount is required before submitting")
  }

  const branch = await ensureBranchOrThrow(app.district || app.branch)
  const product = await ensureProduct()
  if (!product?.id) {
    throw new Error("Could not create or load a loan product")
  }

  const borrower = await ensureBorrower(app, branch.id)
  const termMonths = Math.max(1, Number(app.tenure || app.terms) || 12)

  let applicationId = UUID_RE.test(String(app.applicationId || "")) ? app.applicationId : null

  if (!applicationId) {
    const created = await createApplication({
      branchId: branch.id,
      productId: product.id,
      applicationType: app.applicationType === "group" ? "group" : "individual",
      borrowerId: borrower.id,
      requestedAmount: amount,
      requestedTermMonths: termMonths,
      purpose: app.product || "Consumer loan",
      purposeDetail: app.purpose || undefined,
    })
    applicationId = created?.id
  }

  if (!applicationId) {
    throw new Error("Application creation did not return an ID")
  }

  await submitApplication(applicationId)

  return {
    borrowerId: borrower.id,
    applicationId,
    status: "submitted",
  }
}

/**
 * Looks up whether a Branch Manager has already approved this application and
 * created a pending_disbursement loan. Never auto-approves.
 */
export async function ensureApprovedLoan(app) {
  const pendingLoans = unwrapList(await getLoans({ status: "pending_disbursement" }))

  const matchedLoan = pendingLoans.find((loan) => {
    if (app.loanId && loan.id === app.loanId) return true
    if (app.applicationId && loan.applicationId === app.applicationId) return true
    if (app.borrowerId && loan.borrowerId === app.borrowerId) return true
    return false
  })

  if (!matchedLoan?.id) {
    throw new Error(
      "This application has not been approved by a Branch Manager yet. Submit the application and wait for Branch Manager approval before disbursing."
    )
  }

  return {
    borrowerId: matchedLoan.borrowerId,
    applicationId: matchedLoan.applicationId,
    loanId: matchedLoan.id,
    loan: matchedLoan,
  }
}
