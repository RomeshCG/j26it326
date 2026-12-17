import { AlertTriangle, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"

// Shown instead of demo numbers when the M2 API cannot be reached.
export default function DataUnavailable({ loading, error, onRetry, title }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {loading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          <AlertTriangle className="size-4" />
          <span>Could not load live data: {error || "no data returned"}</span>
          <Button variant="outline" size="sm" onClick={onRetry} className="gap-2">
            <RefreshCw className="size-4" />
            Retry
          </Button>
        </div>
      )}
    </div>
  )
}
