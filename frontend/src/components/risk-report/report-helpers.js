// Display helpers for M1 risk reports. All report data comes from POST /api/risk/assess.

export function classificationMeta(classification) {
  if (classification === "LOW") {
    return {
      label: "Low risk",
      shortLabel: "LOW",
      className:
        "border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      gaugeColor: "#10b981",
      dotClass: "bg-emerald-500",
    }
  }
  if (classification === "HIGH") {
    return {
      label: "High risk",
      shortLabel: "HIGH",
      className:
        "border-transparent bg-destructive/15 text-destructive",
      gaugeColor: "#ef4444",
      dotClass: "bg-destructive",
    }
  }
  return {
    label: "Medium risk",
    shortLabel: "MEDIUM",
    className:
      "border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-300",
    gaugeColor: "#f59e0b",
    dotClass: "bg-amber-500",
  }
}

export function getAiRecommendation(report) {
  const classMeta = classificationMeta(report.classification)
  return {
    risk: report.defaultProbability,
    riskLevel: classMeta.shortLabel,
    recommendation: String(report.recommendation || "review").toUpperCase(),
    reliability: report.reliability ?? null,
    keyFactors: report.keyFactors ?? [],
  }
}

export function formatLkr(amount) {
  return new Intl.NumberFormat("en-LK", {
    style: "currency",
    currency: "LKR",
    maximumFractionDigits: 0,
  }).format(Number(amount) || 0)
}
