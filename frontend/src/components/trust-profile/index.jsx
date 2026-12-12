import { useNavigate } from "react-router-dom"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { useOfficerExplanationStyle } from "@/components/risk-report/useOfficerExplanationStyle"

const DECISION_TYPES = [
  { key: "correctFollow", label: "Correct follow", hint: "Followed the AI when it was right" },
  { key: "correctOverride", label: "Correct override", hint: "Overrode the AI when it was wrong" },
  { key: "incorrectFollow", label: "Incorrect follow", hint: "Followed the AI when it was wrong (over-reliance)" },
  { key: "unnecessaryOverride", label: "Unnecessary override", hint: "Overrode the AI when it was right (under-reliance)" },
]

/** The officer's reliance profile from GET /api/risk/officer-profile (built from study answers). */
export default function TrustProfilePage() {
  const navigate = useNavigate()
  const { trust, profile, error } = useOfficerExplanationStyle()

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Officer calibration
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">My reliance profile</h1>
          <p className="text-sm text-muted-foreground">
            Built from your answers to the reliance study ({trust.answered} of {trust.total} cases)
          </p>
        </div>
        <Badge className={`px-3 py-1.5 text-sm font-semibold ${trust.statusClassName}`}>
          {trust.statusLabel}
        </Badge>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          Profile unavailable: {error}
        </div>
      ) : null}

      <Card className="rounded-xl border bg-card shadow-sm">
        <CardHeader className="border-b border-border/50 pb-4">
          <CardTitle className="text-base font-semibold">Explanation style</CardTitle>
          <CardDescription>Chosen automatically from your reliance status</CardDescription>
        </CardHeader>
        <CardContent className="pt-5 text-sm">
          <p className="font-medium">{trust.explanationStyle.label}</p>
          <p className="text-muted-foreground">{trust.explanationStyle.description}</p>
        </CardContent>
      </Card>

      {profile?.counts ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {DECISION_TYPES.map((t) => (
            <Card key={t.key} className="rounded-xl border bg-card p-5">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t.label}
              </p>
              <p className="mt-1 text-3xl font-semibold tabular-nums">{profile.counts[t.key]}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t.hint}</p>
            </Card>
          ))}
        </div>
      ) : profile ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
          <span>The breakdown of your decisions appears once you finish every study case.</span>
          <Button size="sm" className="cursor-pointer" onClick={() => navigate("/research/reliance-study")}>
            Continue the study
          </Button>
        </div>
      ) : null}
    </div>
  )
}
