import { STATUS_META, getExplanationStyle } from "./officer-profile-style"

/** @param profile GET /api/risk/officer-profile response, or null while loading / unavailable */
export function getOfficerTrustSnapshot(profile) {
  const status = profile?.status ?? "INSUFFICIENT-DATA"
  return {
    status,
    statusLabel: STATUS_META[status].label,
    statusClassName: STATUS_META[status].className,
    answered: profile?.answered ?? 0,
    total: profile?.total ?? 0,
    explanationStyle: getExplanationStyle(profile?.explanationStyle ?? "balanced"),
  }
}

export function getAdaptiveExplanation(report, trust) {
  const defaultRisk = report.defaultProbability

  if (trust.status === "OVER-RELIANT") {
    return {
      mode: "caution",
      headline: "Review required",
      lead: `The assessment predicts a **${defaultRisk}% chance of becoming seriously overdue**.`,
      emphasis: "Do not rely solely on this prediction.",
      uncertainty:
        "The model scores loan terms, branch and product only. It has not seen this borrower's income, debts or expenses.",
      verifyItems: [
        "Recent income activity",
        "Existing debt obligations",
        "Household expenses",
      ],
      tone: "uncertainty",
    }
  }

  if (trust.status === "UNDER-RELIANT") {
    return {
      mode: "evidence",
      headline: "Assessment guidance",
      lead: `The assessment predicts a **${defaultRisk}% chance of becoming seriously overdue**.`,
      emphasis:
        "The model's evidence is the factor list below, learned from 7,245 partner loans under grouped cross-validation (AUC 0.81).",
      uncertainty: null,
      verifyItems: [],
      tone: "confidence",
    }
  }

  return {
    mode: "standard",
    headline: "Assessment summary",
    lead: `The assessment predicts a **${defaultRisk}% chance of becoming seriously overdue** (**${report.classification.toLowerCase()}** band).`,
    emphasis: report.narrative,
    uncertainty: null,
    verifyItems: [],
    tone: "balanced",
  }
}
