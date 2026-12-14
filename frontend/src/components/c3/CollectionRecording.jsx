import { useState } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Home,
  Loader2,
  MapPin,
  Receipt,
  RefreshCw,
  Wallet,
  WifiOff,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatLkr } from "./mock-data"
import { recordCollection, syncOfflineCollections, getOfflineCollections } from "@/lib/m3-api"

const OUTCOMES = [
  { id: "received", label: "Payment Received", icon: Check },
  { id: "partial", label: "Partial Payment", icon: Wallet },
  { id: "not-home", label: "Not Home", icon: Home },
  { id: "conflict", label: "Conflict Reported", icon: AlertTriangle },
]

export default function CollectionRecording({
  stop,
  stopIndex = 0,
  routeTotal = 1,
  routeStops = [],
  onBack,
  onComplete,
  onSelectStop,
}) {
  const [outcome, setOutcome] = useState(null)
  const [amount, setAmount] = useState(stop?.amountDue ? String(stop.amountDue) : "")
  const [notes, setNotes] = useState("")
  const [receipt, setReceipt] = useState(null)
  const [submitError, setSubmitError] = useState(null)
  const [generating, setGenerating] = useState(false)
  const [offlineCount, setOfflineCount] = useState(() => getOfflineCollections().length)
  const [syncing, setSyncing] = useState(false)
  const [syncMessage, setSyncMessage] = useState(null)

  async function handleSyncOffline() {
    setSyncing(true)
    setSyncMessage(null)
    try {
      const res = await syncOfflineCollections()
      setOfflineCount(getOfflineCollections().length)
      const synced = res?.synced ?? 0
      const failed = res?.failed ?? 0
      setSyncMessage(
        failed > 0
          ? `Synced ${synced} entr${synced === 1 ? "y" : "ies"}; ${failed} failed and remain queued.`
          : `Synced ${synced} entr${synced === 1 ? "y" : "ies"} successfully!`
      )
      setTimeout(() => setSyncMessage(null), 4000)
    } catch (err) {
      setSyncMessage(err.message || "Failed to sync offline queue")
    } finally {
      setSyncing(false)
    }
  }

  const borrower = stop?.borrower ?? "Kumari Fernando"
  const due = stop?.amountDue ?? 3500
  const village = stop?.village ?? "Kirindivita"
  const loanId = stop?.loanId ?? "LN-88421"
  const reason = stop?.reason ?? "Due today"
  const priority = stop?.priority ?? stopIndex + 1

  const needsNotes = outcome === "not-home" || outcome === "conflict"
  const canGenerate =
    Boolean(outcome) &&
    !(outcome === "partial" && !amount) &&
    !(needsNotes && !notes.trim())

  const hasRouteNav = routeStops.length > 1 && onSelectStop

  async function handleGenerate() {
    if (!canGenerate) return
    setGenerating(true)
    setSubmitError(null)

    const finalAmount =
      outcome === "received"
        ? due
        : outcome === "partial"
          ? Number(amount)
          : 0

    // Outcome mapping from UI to backend enum
    const outcomeMap = {
      received: "paid",
      partial: "partial",
      "not-home": "not_at_home",
      conflict: "missed",
    }

    const isUuid = (str) =>
      Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str))

    const targetLoanId = isUuid(stop?.loanId)
      ? stop.loanId
      : isUuid(stop?.id)
        ? stop.id
        : null

    const targetScheduleId = isUuid(stop?.scheduleId) ? stop.scheduleId : null

    if (!targetLoanId || !targetScheduleId) {
      setSubmitError(
        "Cannot record collection: this stop is missing a valid loan or repayment schedule ID."
      )
      setGenerating(false)
      return
    }

    try {
      const res = await recordCollection({
        loanId: targetLoanId,
        scheduleId: targetScheduleId,
        visitDate: new Date().toISOString(),
        outcome: outcomeMap[outcome] || "paid",
        amountCollected: finalAmount,
        notes: notes.trim(),
      })

      setReceipt({
        id:
          res?.receipt?.receiptNumber ||
          res?.receiptNumber ||
          res?.collection?.id ||
          res?.localId ||
          res?.id,
        outcome,
        amount: finalAmount,
        notes: notes.trim(),
        offline: Boolean(res?.offline),
      })
    } catch (err) {
      setReceipt(null)
      setSubmitError(
        err?.message || "Failed to record collection. Please verify the loan details and retry."
      )
    } finally {
      setGenerating(false)
      setOfflineCount(getOfflineCollections().length)
    }
  }

  function goToStop(offset) {
    const next = routeStops[stopIndex + offset]
    if (next) onSelectStop?.(next)
  }

  return (
    <div className="mx-auto flex w-full max-w-md flex-col px-3 py-4 sm:px-4 sm:py-6">
      {/* Offline Status & Sync Banner */}
      {offlineCount > 0 ? (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <WifiOff className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>{offlineCount}</strong> payment{offlineCount > 1 ? "s" : ""} saved offline
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleSyncOffline}
            disabled={syncing}
            className="h-7 cursor-pointer border-amber-500/40 bg-background px-2 text-xs hover:bg-amber-500/10"
          >
            <RefreshCw className={`mr-1 size-3 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing..." : "Sync now"}
          </Button>
        </div>
      ) : null}

      {syncMessage ? (
        <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-200">
          {syncMessage}
        </div>
      ) : null}

      <div className="mb-4 space-y-1 px-1">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Component 3 · Field collection
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold tracking-tight">Today&apos;s collection route</h1>
          <Badge variant="secondary">
            Stop {priority} of {routeTotal}
          </Badge>
        </div>
      </div>

      {hasRouteNav ? (
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
          {routeStops.map((routeStop, index) => (
            <button
              key={routeStop.id}
              type="button"
              onClick={() => onSelectStop(routeStop)}
              className={`shrink-0 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                index === stopIndex
                  ? "border-primary bg-primary/5"
                  : "border-border hover:bg-muted/50"
              }`}
            >
              <p className="font-medium">{routeStop.priority}. {routeStop.borrower}</p>
              <p className="text-muted-foreground">{formatLkr(routeStop.amountDue)}</p>
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex min-h-[min(100dvh-8rem,720px)] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="grid grid-cols-[2.5rem_1fr_2.5rem] items-center border-b border-border px-3 py-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label="Back"
            className="cursor-pointer justify-self-start"
          >
            <ArrowLeft />
          </Button>
          <p className="text-center text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Record visit
          </p>
          <span aria-hidden="true" />
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">{borrower}</h2>
            <p className="flex items-center gap-1 text-sm text-muted-foreground">
              <MapPin className="size-3.5" />
              {loanId} · {village}
            </p>
            <p className="text-sm font-medium tabular-nums">Due today {formatLkr(due)}</p>
            <p className="text-sm text-muted-foreground">{reason}</p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            {OUTCOMES.map((item) => {
              const Icon = item.icon
              const active = outcome === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setOutcome(item.id)
                    setReceipt(null)
                    if (item.id === "received") setAmount(String(due))
                    if (item.id !== "partial" && item.id !== "received") {
                      setAmount("")
                    }
                  }}
                  className={`flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border px-2 py-3 text-center text-sm font-medium transition-colors ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-foreground hover:bg-muted"
                  }`}
                >
                  <Icon className="size-6 shrink-0" />
                  <span className="leading-tight">{item.label}</span>
                </button>
              )
            })}
          </div>

          {outcome === "partial" ? (
            <div className="space-y-2">
              <Label htmlFor="partial-amount">Amount received (LKR)</Label>
              <Input
                id="partial-amount"
                type="number"
                inputMode="numeric"
                className="h-11 text-base"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value)
                  setReceipt(null)
                }}
                placeholder="0"
              />
            </div>
          ) : null}

          {needsNotes ? (
            <div className="space-y-2">
              <Label htmlFor="visit-notes">
                Visit notes <span className="text-destructive">*</span>
              </Label>
              <Textarea
                id="visit-notes"
                value={notes}
                onChange={(event) => {
                  setNotes(event.target.value)
                  setReceipt(null)
                }}
                placeholder={
                  outcome === "conflict"
                    ? "Describe the conflict, people involved, and follow-up…"
                    : "Who you spoke to, when to retry, any message left…"
                }
              />
            </div>
          ) : null}

          {(outcome === "received" || outcome === "partial") && !needsNotes ? (
            <div className="space-y-2">
              <Label htmlFor="optional-notes">Notes (optional)</Label>
              <Textarea
                id="optional-notes"
                value={notes}
                onChange={(event) => {
                  setNotes(event.target.value)
                  setReceipt(null)
                }}
                placeholder="Cash denomination, promise date, or borrower comment…"
              />
            </div>
          ) : null}

          {submitError ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive">
              <p className="font-medium">Collection not recorded</p>
              <p className="mt-1 text-xs">{submitError}</p>
            </div>
          ) : null}

          {receipt ? (
            <div className="rounded-xl border border-border bg-muted/60 p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Receipt
              </p>
              <p className="mt-1 text-sm font-medium">{receipt.id}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {OUTCOMES.find((item) => item.id === receipt.outcome)?.label}
                {receipt.amount > 0 ? ` · ${formatLkr(receipt.amount)}` : ""}
              </p>
              {receipt.notes ? (
                <p className="mt-2 text-sm text-muted-foreground">{receipt.notes}</p>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="space-y-2 border-t border-border p-4">
          {hasRouteNav && !receipt ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1 cursor-pointer"
                disabled={stopIndex <= 0}
                onClick={() => goToStop(-1)}
              >
                <ChevronLeft />
                Previous
              </Button>
              <Button
                type="button"
                variant="outline"
                className="flex-1 cursor-pointer"
                disabled={stopIndex >= routeStops.length - 1}
                onClick={() => goToStop(1)}
              >
                Next
                <ChevronRight />
              </Button>
            </div>
          ) : null}

          {submitError ? (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-destructive">
              <p className="font-medium">Collection not recorded</p>
              <p className="mt-1 text-xs">{submitError}</p>
            </div>
          ) : null}

          {receipt ? (
            <Button
              type="button"
              size="lg"
              className="h-12 w-full cursor-pointer text-sm font-medium"
              onClick={() => onComplete?.()}
            >
              <Home />
              Back to dashboard
            </Button>
          ) : (
            <Button
              type="button"
              size="lg"
              className="h-12 w-full cursor-pointer text-sm font-medium"
              disabled={!canGenerate || generating}
              onClick={handleGenerate}
            >
              {generating ? <Loader2 className="animate-spin" /> : <Receipt />}
              Generate receipt
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
