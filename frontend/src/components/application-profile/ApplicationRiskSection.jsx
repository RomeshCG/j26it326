import { useNavigate } from "react-router-dom"
import { ExternalLink } from "lucide-react"

import { BORROWERS } from "@/components/borrower-management/mock-data"
import { mapFormToM1Features } from "@/lib/m1-feature-mapper"
import { Button } from "@/components/ui/button"

function findBorrowerForApplication(application) {
  return BORROWERS.find(
    (borrower) =>
      borrower.applicationId === application.id || borrower.id === application.borrowerId
  )
}

/** Entry point to the live M1 risk report; the score itself is always computed there by the API. */
export default function ApplicationRiskSection({ application }) {
  const navigate = useNavigate()

  if (application.status !== "assessed") {
    return null
  }

  const form = application.form ?? {}
  const borrower = findBorrowerForApplication(application)

  function openFullReport() {
    const isVehicle = application.loanType === "hire-purchase"
    navigate("/loan-officer/risk-report", {
      state: {
        applicationId: application.uuid || application.id,
        applicant: {
          name: form.fullName || "Unnamed applicant",
          nic: form.nic || form.businessRegNo || "—",
          date: form.applicationDate || new Date().toISOString().slice(0, 10),
        },
        loanAmount: form.loanAmount || form.financeAmount,
        product: borrower?.product ?? null,
        features: application.features || mapFormToM1Features(form, isVehicle),
      },
    })
  }

  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-t border-border/50 pt-8">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">Credit risk assessment</h2>
        <p className="text-sm text-muted-foreground">
          Scored live by the M1 model with its explanation
        </p>
      </div>
      <Button type="button" variant="outline" className="cursor-pointer" onClick={openFullReport}>
        <ExternalLink />
        Open risk report
      </Button>
    </div>
  )
}
