import { useEffect, useState } from "react"
import { FlaskConical, Loader2 } from "lucide-react"

import AdaptiveExplanation from "@/components/risk-report/AdaptiveExplanation"
import AiRecommendationCard from "@/components/risk-report/AiRecommendationCard"
import ShapContributors from "@/components/risk-report/ShapContributors"
import { mapAssessResponseToReport } from "@/components/risk-report/map-api-report"
import { formatLkr } from "@/components/risk-report/report-helpers"
import { useOfficerExplanationStyle } from "@/components/risk-report/useOfficerExplanationStyle"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { getStudyCases, saveStudyDecision } from "@/lib/api"

/** A seeded study case in the same shape as a live /api/risk/assess response. */
function toReport(c) {
  const api = {
    overdue_prob: c.overdueProb,
    risk_pct: Math.round(c.overdueProb * 10000) / 100,
    risk_band: c.riskBand,
    recommendation: c.recommendation,
    reliability: "normal",
    model_version: c.modelVersion,
    explanation: { top_factors: c.topFactors, unseen_categories: [] },
  }
  return mapAssessResponseToReport(api, { applicant: { name: `Study case ${c.caseNo}` } }, [], c.features)
}

/**
 * M1 reliance study: past loans with known outcomes. The officer accepts or overrides the AI on
 * each; the backend scores the answer and updates the reliance profile, which picks the next
 * explanation style. Outcomes are never shown here.
 */
export default function RelianceStudyPage() {
  const { styleId, trust, refresh } = useOfficerExplanationStyle()
  const [cases, setCases] = useState(null)
  const [error, setError] = useState(null)
  const [decision, setDecision] = useState(null)
  const [reasoning, setReasoning] = useState("")
  const [saving, setSaving] = useState(false)

  function load() {
    getStudyCases()
      .then((r) => setCases(r.cases))
      .catch((e) => setError(e?.message || "Study cases unavailable"))
  }
  useEffect(load, [])

  const current = cases?.find((c) => !c.answered)
  const report = current ? toReport(current) : null
  const answered = cases ? cases.filter((c) => c.answered).length : 0

  async function submit() {
    setSaving(true)
    setError(null)
    try {
      await saveStudyDecision({
        caseId: current.id,
        decision,
        reasoning: reasoning.trim() || undefined,
        explanationMode: `adaptive:${styleId}`,
      })
      setDecision(null)
      setReasoning("")
      setCases((all) => all.map((c) => (c.id === current.id ? { ...c, answered: true } : c)))
      refresh()
    } catch (e) {
      setError(e?.message || "Could not save the answer")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <FlaskConical className="size-4" /> Reliance study
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {cases ? `Case ${Math.min(answered + 1, cases.length)} of ${cases.length}` : "Loading…"}
        </h1>
        <p className="text-sm text-muted-foreground">
          Past loans from the partner MFI. Decide as you would for a new application: accept the AI
          recommendation or override it.
        </p>
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {cases && cases.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No study cases yet. Run <code>npm run seed:m1-study</code> in the backend.
        </p>
      ) : null}

      {cases && cases.length > 0 && !current ? (
        <Card className="rounded-xl border bg-card">
          <CardContent className="py-6 text-sm">
            Study complete. Thank you. Your reliance profile is on the trust profile page.
          </CardContent>
        </Card>
      ) : null}

      {report ? (
        <>
          <Card className="rounded-xl border bg-card">
            <CardHeader className="pb-2">
              <CardTitle className="text-base font-semibold">Loan terms</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 text-sm sm:grid-cols-2">
              <p>Amount: {formatLkr(current.features.contract_amount)}</p>
              <p>Term: {current.features.tenure} instalments of {formatLkr(current.features.installment)}</p>
              <p>Branch: {current.features.branch}</p>
              <p>Product: {current.features.product}</p>
            </CardContent>
          </Card>

          <ShapContributors contributors={report.shapContributors} />
          <AdaptiveExplanation
            report={report}
            trust={trust}
            activeAction={decision}
            onViewEvidence={() => {}}
            onAcceptRecommendation={() => setDecision("accept")}
            onOverride={() => setDecision("override")}
          />
          <AiRecommendationCard report={report} />

          <Card className="rounded-xl border bg-card">
            <CardContent className="space-y-3 pt-5">
              <div className="flex gap-3">
                <Button
                  type="button"
                  variant={decision === "accept" ? "default" : "outline"}
                  className="cursor-pointer"
                  onClick={() => setDecision("accept")}
                >
                  Accept: {report.recommendation}
                </Button>
                <Button
                  type="button"
                  variant={decision === "override" ? "default" : "outline"}
                  className="cursor-pointer"
                  onClick={() => setDecision("override")}
                >
                  Override
                </Button>
              </div>
              <Label htmlFor="study-reason">
                Reasoning {decision === "override" ? "(required)" : "(optional)"}
              </Label>
              <Textarea
                id="study-reason"
                value={reasoning}
                onChange={(e) => setReasoning(e.target.value)}
              />
              <Button
                type="button"
                className="cursor-pointer"
                disabled={!decision || (decision === "override" && !reasoning.trim()) || saving}
                onClick={submit}
              >
                {saving ? <Loader2 className="animate-spin" /> : null}
                Submit and next case
              </Button>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}
