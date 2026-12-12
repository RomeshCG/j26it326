// Explanation styles and reliance statuses. The style an officer sees is chosen by the backend
// from their reliance-study answers (GET /api/risk/officer-profile), never picked by hand.

export const EXPLANATION_STYLES = [
  {
    id: "high-reliance",
    label: "Caution",
    status: "OVER-RELIANT",
    description: "Emphasises uncertainty and independent verification",
  },
  {
    id: "balanced",
    label: "Balanced",
    status: "WELL-CALIBRATED",
    description: "Standard balanced assessment summary",
  },
  {
    id: "low-reliance",
    label: "Evidence",
    status: "UNDER-RELIANT",
    description: "Highlights strongest supporting evidence",
  },
]

export const STATUS_META = {
  "OVER-RELIANT": {
    label: "Over-reliant",
    className: "border-transparent bg-orange-500/15 text-orange-700 dark:text-orange-300",
  },
  "UNDER-RELIANT": {
    label: "Under-reliant",
    className: "border-transparent bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  "WELL-CALIBRATED": {
    label: "Well calibrated",
    className: "border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  "INSUFFICIENT-DATA": {
    label: "Not enough study answers",
    className: "border-transparent bg-muted text-muted-foreground",
  },
}

export function getExplanationStyle(styleId) {
  return EXPLANATION_STYLES.find((style) => style.id === styleId) ?? EXPLANATION_STYLES[1]
}
