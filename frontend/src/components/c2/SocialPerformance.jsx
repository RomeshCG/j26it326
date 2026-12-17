import React, { useState, useCallback, useEffect } from "react"
import { Link } from "react-router-dom"
import {
    TrendingUp,
    TrendingDown,
    AlertTriangle,
    CheckCircle2,
    Users,
    Activity,
    BarChart2,
    BookOpen,
    ArrowDownRight,
    ArrowRight,
    ChevronDown,
    Minus,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card"

import { fetchLatestMdi } from "@/lib/m2-api"
import {
    MONTHS_12,
    SOCIAL_DASHBOARD_METRICS,
    SOCIAL_INDICATORS,
    SOCIAL_SUMMARY,
} from "./social-performance-data"

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────

/** Determine if a trend is "good" (positive performance) */
function isTrendPositive(indicator) {
    if (indicator.improvDir === "up") return indicator.changePct >= 0
    return indicator.changePct <= 0
}

/** Compute display status label */
function getStatusLabel(status) {
    if (status === "improving") return "Improving"
    if (status === "attention") return "Needs Attention"
    return "Stable"
}

/** Status badge consistent with existing design */
function StatusBadge({ status }) {
    const map = {
        improving: {
            cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
            label: "Improving",
        },
        stable: { cls: "bg-blue-500/15 text-blue-500 border-blue-500/25", label: "Stable" },
        attention: {
            cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
            label: "Needs Attention",
        },
    }
    const s = map[status] || map.stable
    return (
        <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${s.cls}`}
        >
            {s.label}
        </span>
    )
}

// ─────────────────────────────────────────────────────────────
// Large 12-month SVG chart (used only in the detail section)
// ─────────────────────────────────────────────────────────────

/** Large detailed 12-month SVG chart with axis labels and tooltip support */
function LargeTrendChart({ indicator }) {
    const [hoveredIdx, setHoveredIdx] = useState(null)
    const data = indicator.monthlyData
    const min = Math.min(...data)
    const max = Math.max(...data)
    const range = max - min || 1

    const W = 560
    const H = 200
    const PAD_L = 52
    const PAD_R = 16
    const PAD_T = 16
    const PAD_B = 32

    const chartW = W - PAD_L - PAD_R
    const chartH = H - PAD_T - PAD_B

    const pts = data.map((v, i) => {
        const x = PAD_L + (i / (data.length - 1)) * chartW
        const y = PAD_T + chartH - ((v - min) / range) * chartH
        return { x, y, v, month: MONTHS_12[i] }
    })

    const polylineStr = pts.map((p) => `${p.x},${p.y}`).join(" ")
    const areaPath = `M${pts[0].x},${pts[0].y} L${pts.map((p) => `${p.x},${p.y}`).join(" L")} L${pts[pts.length - 1].x},${PAD_T + chartH} L${PAD_L},${PAD_T + chartH} Z`

    // Y-axis labels
    const yAxisSteps = 5
    const yLabels = Array.from({ length: yAxisSteps + 1 }, (_, i) => {
        const val = min + (range / yAxisSteps) * i
        return {
            val: Math.round(val * 10) / 10,
            y: PAD_T + chartH - ((val - min) / range) * chartH,
        }
    })

    const hovered = hoveredIdx !== null ? pts[hoveredIdx] : null

    return (
        <div className="relative w-full" style={{ userSelect: "none" }}>
            <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full"
                style={{ height: 200 }}
                preserveAspectRatio="xMidYMid meet"
            >
                <defs>
                    <linearGradient id={`lg-${indicator.id}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={indicator.color} stopOpacity="0.18" />
                        <stop offset="100%" stopColor={indicator.color} stopOpacity="0.01" />
                    </linearGradient>
                </defs>

                {/* Grid lines */}
                {yLabels.map((yl, i) => (
                    <g key={i}>
                        <line
                            x1={PAD_L}
                            y1={yl.y}
                            x2={W - PAD_R}
                            y2={yl.y}
                            stroke="currentColor"
                            strokeWidth="0.4"
                            strokeDasharray="3,3"
                            className="text-border"
                        />
                        <text
                            x={PAD_L - 6}
                            y={yl.y + 3}
                            textAnchor="end"
                            fontSize="8"
                            className="fill-muted-foreground"
                        >
                            {yl.val}{indicator.unit}
                        </text>
                    </g>
                ))}

                {/* Hover vertical line */}
                {hovered && (
                    <line
                        x1={hovered.x}
                        y1={PAD_T}
                        x2={hovered.x}
                        y2={PAD_T + chartH}
                        stroke={indicator.color}
                        strokeWidth="1"
                        strokeDasharray="3,2"
                        opacity="0.5"
                    />
                )}

                {/* Area fill */}
                <path d={areaPath} fill={`url(#lg-${indicator.id})`} />

                {/* Line */}
                <polyline
                    fill="none"
                    stroke={indicator.color}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={polylineStr}
                />

                {/* Data points + hover zones */}
                {pts.map((p, i) => (
                    <g key={i}>
                        <rect
                            x={p.x - 14}
                            y={PAD_T}
                            width="28"
                            height={chartH}
                            fill="transparent"
                            onMouseEnter={() => setHoveredIdx(i)}
                            onMouseLeave={() => setHoveredIdx(null)}
                            style={{ cursor: "crosshair" }}
                        />
                        <circle
                            cx={p.x}
                            cy={p.y}
                            r={hoveredIdx === i ? 4 : 2.5}
                            fill={indicator.color}
                            stroke="var(--background, #111)"
                            strokeWidth="1.5"
                        />
                    </g>
                ))}

                {/* X-axis labels */}
                {pts
                    .filter((_, i) => i % 2 === 0 || i === pts.length - 1)
                    .map((p, i) => (
                        <text
                            key={i}
                            x={p.x}
                            y={H - 6}
                            textAnchor="middle"
                            fontSize="7.5"
                            className="fill-muted-foreground uppercase"
                        >
                            {p.month}
                        </text>
                    ))}
            </svg>

            {/* Tooltip */}
            {hovered && (
                <div
                    className="pointer-events-none absolute z-10 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-lg"
                    style={{
                        top: 4,
                        left: `calc(${(hovered.x / W) * 100}% + 8px)`,
                        transform: hovered.x > W * 0.7 ? "translateX(calc(-100% - 16px))" : "none",
                    }}
                >
                    <div className="font-semibold text-foreground">{hovered.month}</div>
                    <div style={{ color: indicator.color }} className="font-bold text-sm">
                        {hovered.v}{indicator.unit}
                    </div>
                </div>
            )}
        </div>
    )
}

// ─────────────────────────────────────────────────────────────
// INDICATOR SELECTION CARD (compact)
// ─────────────────────────────────────────────────────────────

function IndicatorCard({ indicator, isSelected, onClick }) {
    const positive = isTrendPositive(indicator)
    const TrendIcon = indicator.changePct >= 0 ? TrendingUp : TrendingDown
    const trendColor = positive ? "text-emerald-500" : "text-amber-500"
    const mdiPositive = indicator.mdiContribution >= 0

    return (
        <button
            onClick={onClick}
            id={`indicator-card-${indicator.id}`}
            aria-pressed={isSelected}
            className={[
                "w-full text-left rounded-xl border p-4 transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500",
                isSelected
                    ? "border-emerald-500/60 bg-emerald-500/8 shadow-md ring-1 ring-emerald-500/30"
                    : "border-border bg-card hover:border-border/80 hover:bg-muted/30 shadow-sm",
            ].join(" ")}
        >
            {/* Header row: icon + name / status badge */}
            <div className="flex items-start justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                    <span
                        className="text-base leading-none"
                        style={{ color: indicator.color }}
                        aria-hidden="true"
                    >
                        {indicator.icon}
                    </span>
                    <span className="text-sm font-semibold text-foreground leading-tight">{indicator.name}</span>
                </div>
                <StatusBadge status={indicator.status} />
            </div>

            {/* Current value + YoY change on one row */}
            <div className="flex items-end justify-between gap-2 mb-4">
                <span className="text-2xl font-bold text-foreground tabular-nums">
                    {indicator.currentValue}{indicator.unit}
                </span>
                <div className={`flex items-center gap-0.5 text-xs font-semibold ${trendColor}`}>
                    <TrendIcon size={13} />
                    {indicator.changePct >= 0 ? "+" : ""}
                    {indicator.changePct}%
                </div>
            </div>

            {/* MDI contribution */}
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground border-t border-border/40 pt-2">
                <span>MDI contribution</span>
                <span
                    className={`font-bold tabular-nums ${mdiPositive ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}
                >
                    {mdiPositive ? "+" : ""}
                    {indicator.mdiContribution}
                </span>
            </div>
        </button>
    )
}

// ─────────────────────────────────────────────────────────────
// MDI CONTRIBUTION BAR
// ─────────────────────────────────────────────────────────────

function MdiContributionVisual({ value }) {
    const MAX = 15
    const pct = Math.min(Math.round((Math.abs(value) / MAX) * 100), 100)
    const isPositive = value >= 0

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between">
                <span
                    className={`text-3xl font-bold tabular-nums ${isPositive ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}
                >
                    {isPositive ? "+" : ""}
                    {value}
                </span>
                <span
                    className={`text-xs font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border ${isPositive
                        ? "text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                        : "text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10"
                        }`}
                >
                    {isPositive ? "Positive" : "Negative"} Impact
                </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-muted/40 overflow-hidden">
                <div
                    className={`h-full rounded-full transition-all duration-500 ${isPositive ? "bg-emerald-500" : "bg-amber-500"}`}
                    style={{ width: `${pct}%` }}
                />
            </div>
            <p className="text-[11px] text-muted-foreground">
                {isPositive ? "Positive" : "Negative"} contribution to MDI
                &nbsp;·&nbsp; contribution level: {pct >= 75 ? "High" : pct >= 40 ? "Moderate" : "Low"}
            </p>
        </div>
    )
}

// ─────────────────────────────────────────────────────────────
// BRANCH PERFORMANCE HORIZONTAL BARS
// ─────────────────────────────────────────────────────────────

function BranchPerformanceBars({ indicator }) {
    const data = [...indicator.branchData]
    // For indicators where lower is better, best = minimum
    const sortedForBest = indicator.improvDir === "down"
        ? [...data].sort((a, b) => a.value - b.value)
        : [...data].sort((a, b) => b.value - a.value)

    const bestBranch = sortedForBest[0]
    const worstBranch = sortedForBest[sortedForBest.length - 1]
    const maxVal = Math.max(...data.map((d) => d.value))
    const minVal = Math.min(...data.map((d) => d.value))

    const getBranchStatus = (branch) => {
        if (branch.name === bestBranch.name) return "best"
        if (branch.name === worstBranch.name) return "attention"
        return "normal"
    }

    return (
        <div className="space-y-4">
            {/* Best / Attention callouts */}
            <div className="flex flex-wrap gap-2 text-xs">
                <div className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1">
                    <CheckCircle2 size={12} className="text-emerald-500" />
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                        Best: <strong>{bestBranch.name}</strong>
                    </span>
                </div>
                <div className="flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1">
                    <AlertTriangle size={12} className="text-amber-500" />
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                        Needs Attention: <strong>{worstBranch.name}</strong>
                    </span>
                </div>
            </div>

            {/* Bars */}
            <div className="space-y-2.5">
                {data.map((branch) => {
                    const barPct = ((branch.value - minVal) / ((maxVal - minVal) || 1)) * 100
                    const branchStatus = getBranchStatus(branch)
                    const barColor =
                        branchStatus === "best"
                            ? "bg-emerald-500"
                            : branchStatus === "attention"
                                ? "bg-amber-500"
                                : "bg-blue-500/60"

                    return (
                        <div key={branch.name} className="flex items-center gap-3">
                            <span className="w-24 shrink-0 text-sm text-foreground font-medium">{branch.name}</span>
                            <div className="flex-1 h-2 rounded-full bg-muted/40 overflow-hidden">
                                <div
                                    className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                                    style={{ width: `${Math.max(barPct, 4)}%` }}
                                />
                            </div>
                            <span className="w-14 text-right text-sm font-semibold tabular-nums text-foreground">
                                {branch.value}{indicator.unit}
                            </span>
                            {branchStatus === "best" && (
                                <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                            )}
                            {branchStatus === "attention" && (
                                <AlertTriangle size={13} className="text-amber-500 shrink-0" />
                            )}
                            {branchStatus === "normal" && (
                                <span className="w-[13px] shrink-0" />
                            )}
                        </div>
                    )
                })}
            </div>
        </div>
    )
}

// ─────────────────────────────────────────────────────────────
// MDI FORMULA BREAKDOWN TABLE
// ─────────────────────────────────────────────────────────────

// Only used to highlight the indicator selected above in the table.
const SELECTED_TO_INDICATOR = {
    low_income_clients: "low_income",
    rural_borrowers: "rural",
    female_borrower_ratio: "female",
    poverty_proxy_score: "poverty",
    client_dropout_rate: "dropout",
}

// Reads the latest MDI from the API: weights come from mdi_settings.toml (7 indicators).
// Positive contribution = adverse (adds to drift), negative = favourable.
function MdiFormulaBreakdown({ selectedId }) {
    const [mdi, setMdi] = useState(null)
    const [error, setError] = useState(null)
    useEffect(() => {
        fetchLatestMdi().then(setMdi).catch((e) => setError(e.message || "Could not load the MDI"))
    }, [])

    if (error) {
        return <p className="text-sm text-red-500">MDI breakdown unavailable: {error}</p>
    }
    if (!mdi) {
        return <p className="text-sm text-muted-foreground">Loading MDI breakdown…</p>
    }
    const rows = mdi.contributingTrends ?? []
    const maxAbs = Math.max(...rows.map((r) => Math.abs(r.contribution)), 0.001)

    return (
        <div className="space-y-3">
            <div className="rounded-lg border border-border/50 bg-muted/10 px-4 py-2 text-sm text-foreground/80 font-mono">
                MDI = Σ (Weight × Indicator Trend)
            </div>
            <div className="rounded-xl border border-border overflow-hidden">
                <table className="w-full text-sm" aria-label="mdi-formula-breakdown">
                    <thead>
                        <tr className="border-b border-border bg-muted/20">
                            <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                Indicator
                            </th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                Weight
                            </th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                Trend
                            </th>
                            <th className="px-4 py-3 text-right text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                Contribution
                            </th>
                            <th className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider w-32">
                                Impact Bar
                            </th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                        {rows.map((row) => {
                            const pct = Math.round((Math.abs(row.contribution) / maxAbs) * 100)
                            const isActive = row.indicator === SELECTED_TO_INDICATOR[selectedId]
                            const adverse = row.contribution > 0
                            return (
                                <tr
                                    key={row.indicator}
                                    className={`transition-colors ${isActive ? "bg-emerald-500/5" : "hover:bg-muted/10"}`}
                                >
                                    <td className="px-4 py-3 font-medium text-foreground">
                                        {isActive && (
                                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 mr-2 mb-0.5" />
                                        )}
                                        {row.label}
                                    </td>
                                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                                        {row.weight.toFixed(2)}
                                    </td>
                                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                                        {row.relativeChange >= 0 ? "+" : ""}
                                        {(row.relativeChange * 100).toFixed(1)}%
                                    </td>
                                    <td
                                        className={`px-4 py-3 text-right tabular-nums font-semibold ${adverse
                                            ? "text-amber-600 dark:text-amber-400"
                                            : "text-emerald-600 dark:text-emerald-400"
                                            }`}
                                    >
                                        {adverse ? "+" : ""}
                                        {row.contribution.toFixed(2)}
                                    </td>
                                    <td className="px-4 py-3">
                                        <div className="h-1.5 w-full rounded-full bg-muted/40 overflow-hidden">
                                            <div
                                                className={`h-full rounded-full ${adverse ? "bg-amber-500" : "bg-emerald-500"}`}
                                                style={{ width: `${pct}%` }}
                                            />
                                        </div>
                                    </td>
                                </tr>
                            )
                        })}
                    </tbody>
                    <tfoot>
                        <tr className="border-t border-border bg-muted/20">
                            <td colSpan={3} className="px-4 py-3 text-sm font-semibold text-foreground">
                                Current MDI Score
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-xl text-foreground tabular-nums">
                                {mdi.mdi?.toFixed(1)}
                            </td>
                            <td className="px-4 py-3" />
                        </tr>
                    </tfoot>
                </table>
            </div>
            <p className="text-[10px] text-muted-foreground">
                Period {mdi.period?.slice(0, 7)} · source: {mdi.dataSource}. Positive contribution adds to drift.
            </p>
        </div>
    )
}

// ─────────────────────────────────────────────────────────────
// MAIN PAGE
// ─────────────────────────────────────────────────────────────

export default function SocialPerformance() {
    const [selectedId, setSelectedId] = useState("low_income_clients")
    const [period, setPeriod] = useState("Last 12 Months")

    const selected = SOCIAL_INDICATORS.find((ind) => ind.id === selectedId)
    const positive = isTrendPositive(selected)
    const TrendIcon = selected.changePct >= 0 ? TrendingUp : TrendingDown
    const trendColor = positive ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"

    const handleSelect = useCallback((id) => {
        setSelectedId(id)
    }, [])

    return (
        <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Component 2 · Social performance
                    </p>
                    <h1 className="text-2xl font-semibold tracking-tight">Social performance</h1>
                    <p className="text-sm text-muted-foreground">
                        Deep-dive into social indicators that drive the mission drift index
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                        <ChevronDown size={14} className="text-muted-foreground" />
                        <select
                            id="sp-period-selector"
                            className="cursor-pointer bg-transparent text-sm font-medium outline-none"
                            value={period}
                            onChange={(e) => setPeriod(e.target.value)}
                            aria-label="period-selector"
                        >
                            <option>Last 12 Months</option>
                            <option>Last 6 Months</option>
                            <option>Last 24 Months</option>
                        </select>
                    </div>
                    <Button asChild variant="outline" size="sm" className="cursor-pointer">
                        <Link to="/alerts">Mission drift dashboard</Link>
                    </Button>
                </div>
            </div>

            <Card className="rounded-xl border bg-card shadow-sm">
                <CardHeader className="border-b border-border/50 pb-4">
                    <CardDescription className="text-xs uppercase tracking-wide">
                        Aligned with mission drift dashboard
                    </CardDescription>
                    <CardTitle className="text-base font-semibold">Social performance overview</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-3 pt-5 sm:grid-cols-2 lg:grid-cols-4">
                    {SOCIAL_DASHBOARD_METRICS.map((metric) => (
                        <div key={metric.label} className="rounded-lg border bg-muted/30 p-4">
                            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                                {metric.label}
                            </p>
                            <p className="mt-2 inline-flex items-center gap-1 text-lg font-semibold tabular-nums text-destructive">
                                <ArrowDownRight className="size-4" />
                                {metric.change}%
                            </p>
                        </div>
                    ))}
                </CardContent>
            </Card>

            <Card className="rounded-xl border bg-card shadow-sm">
                <CardHeader className="border-b border-border/50 pb-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <CardTitle className="text-base font-semibold">Mission drift summary</CardTitle>
                            <CardDescription>{SOCIAL_SUMMARY.assessment}</CardDescription>
                        </div>
                        <Button asChild variant="link" className="cursor-pointer px-0">
                            <Link to="/mission-drift/detail">View MDI detail</Link>
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="grid gap-4 pt-5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Current MDI</p>
                        <p className="mt-1 text-3xl font-semibold tabular-nums">{SOCIAL_SUMMARY.mdi}</p>
                        <Badge variant="secondary" className="mt-2">{SOCIAL_SUMMARY.status}</Badge>
                    </div>
                    <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Improving</p>
                        <p className="mt-1 text-3xl font-semibold tabular-nums">
                            {SOCIAL_SUMMARY.improving}
                            <span className="text-lg text-muted-foreground"> / {SOCIAL_SUMMARY.total}</span>
                        </p>
                    </div>
                    <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Needs attention</p>
                        <p className="mt-1 text-3xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                            {SOCIAL_SUMMARY.attention}
                            <span className="text-lg text-muted-foreground"> / {SOCIAL_SUMMARY.total}</span>
                        </p>
                    </div>
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm leading-relaxed">
                        {SOCIAL_SUMMARY.insight}
                    </div>
                </CardContent>
            </Card>

            <div>
                <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                    <Activity className="text-primary" size={20} />
                    Social indicator explorer
                </h2>
                <p className="text-sm text-muted-foreground mt-0.5">
                    Select an indicator to review trend, branch performance, and MDI contribution.
                </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {SOCIAL_INDICATORS.map((ind) => (
                    <IndicatorCard
                        key={ind.id}
                        indicator={ind}
                        isSelected={ind.id === selectedId}
                        onClick={() => handleSelect(ind.id)}
                    />
                ))}
            </div>

            {/* ── 4. DYNAMIC INDICATOR ANALYSIS ── */}
                {selected && (
                    <section className="space-y-6" id="indicator-analysis-section">

                        {/* Section heading */}
                        <div className="flex items-center gap-2 pb-2 border-b border-border">
                            <BarChart2 size={18} className="text-emerald-600 dark:text-emerald-400" />
                            <h2 className="text-lg font-semibold text-foreground">
                                Indicator Analysis
                            </h2>
                            <ArrowRight size={14} className="text-muted-foreground" />
                            <span className="text-lg font-semibold" style={{ color: selected.color }}>
                                {selected.name}
                            </span>
                        </div>

                        {/* ── Indicator current value + trend ── */}
                        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                                <div>
                                    <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                                        {selected.name}
                                    </div>
                                    <div className="flex items-end gap-3">
                                        <span className="text-5xl font-bold text-foreground tabular-nums">
                                            {selected.currentValue}{selected.unit}
                                        </span>
                                        <div className={`flex items-center gap-1 pb-1 text-base font-semibold ${trendColor}`}>
                                            <TrendIcon size={18} />
                                            {selected.changePct >= 0 ? "+" : ""}
                                            {selected.changePct}% over last 12 months
                                        </div>
                                    </div>
                                </div>
                                <div className="flex flex-col gap-2 sm:items-end">
                                    <StatusBadge status={selected.status} />
                                    <div className="text-sm text-muted-foreground">
                                        MDI Contribution:{" "}
                                        <span
                                            className={`font-bold tabular-nums ${selected.mdiContribution >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}
                                        >
                                            {selected.mdiContribution >= 0 ? "+" : ""}
                                            {selected.mdiContribution}
                                        </span>
                                    </div>
                                    <div className="text-sm text-muted-foreground">
                                        Impact:{" "}
                                        <span className={`font-medium ${selected.mdiContribution >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                                            {selected.mdiContribution >= 0 ? "Positive" : "Negative"}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── 5. 12-Month Trend Chart + Analysis ── */}
                        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">

                            {/* Chart — larger, takes 3/5 columns on large screens */}
                            <div className="lg:col-span-3 rounded-2xl border border-border bg-card p-5 shadow-sm">
                                <h3 className="text-sm font-semibold text-foreground mb-1">
                                    12-Month Trend
                                </h3>
                                <p className="text-xs text-muted-foreground mb-4">
                                    {period} · Hover to inspect monthly values
                                </p>
                                <LargeTrendChart indicator={selected} />
                                {/* Month x-axis full list below chart */}
                                <div className="mt-4 flex justify-between text-[9px] text-muted-foreground uppercase tracking-wide">
                                    {MONTHS_12.map((m) => (
                                        <span key={m}>{m}</span>
                                    ))}
                                </div>
                            </div>

                            {/* Trend Analysis summary — 2/5 columns */}
                            <div className="lg:col-span-2 rounded-2xl border border-border bg-card p-5 shadow-sm space-y-5">
                                <div>
                                    <h3 className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-3">
                                        Trend Analysis
                                    </h3>
                                    <p className="text-sm text-foreground/85 leading-relaxed">
                                        {selected.trendSummary}
                                    </p>
                                </div>
                                <div className="space-y-2 text-sm">
                                    <div className="flex justify-between items-center py-1.5 border-b border-border/40">
                                        <span className="text-muted-foreground">Overall change</span>
                                        <span className={`font-semibold tabular-nums ${positive ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                                            {selected.overallChange}
                                        </span>
                                    </div>
                                    <div className="flex justify-between items-center py-1.5 border-b border-border/40">
                                        <span className="text-muted-foreground">Trend</span>
                                        <span className="font-medium text-foreground">{selected.trend}</span>
                                    </div>
                                    <div className="flex justify-between items-center py-1.5 border-b border-border/40">
                                        <span className="text-muted-foreground">Performance</span>
                                        <StatusBadge status={selected.status} />
                                    </div>
                                    <div className="flex justify-between items-center py-1.5">
                                        <span className="text-muted-foreground">Directionality</span>
                                        <span className="text-xs font-medium text-foreground">
                                            {selected.improvDir === "up" ? "Higher = Better" : "Lower = Better"}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── 6. MDI CONTRIBUTION ── */}
                        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
                            <div>
                                <h3 className="text-sm font-semibold text-foreground mb-0.5">
                                    Contribution to MDI
                                </h3>
                                <p className="text-xs text-muted-foreground">
                                    How {selected.name} currently influences the Mission Drift Index score.
                                </p>
                            </div>
                            <MdiContributionVisual value={selected.mdiContribution} />
                        </div>

                        {/* ── 7. BRANCH PERFORMANCE ── */}
                        <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
                            <div>
                                <h3 className="text-sm font-semibold text-foreground mb-0.5 flex items-center gap-2">
                                    <Users size={16} className="text-purple-500" />
                                    Branch Performance
                                </h3>
                                <p className="text-xs text-muted-foreground">
                                    Compare {selected.name} across branches.
                                </p>
                            </div>
                            <BranchPerformanceBars indicator={selected} />
                        </div>

                        {/* ── 8. WHY THIS INDICATOR MATTERS + RESEARCH INTERPRETATION ── */}
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

                            {/* Why it matters */}
                            <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-3">
                                <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                                    <BookOpen size={15} className="text-blue-500" />
                                    Why This Indicator Matters
                                </h3>
                                <p className="text-sm text-foreground/80 leading-relaxed">
                                    {selected.whyItMatters}
                                </p>
                            </div>

                            {/* Assessment notes */}
                            <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
                                <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                                    <BookOpen size={15} className="text-blue-500" />
                                    Assessment notes
                                </h3>
                                <p className="text-sm text-foreground/80 leading-relaxed">
                                    {selected.interpretation}
                                </p>
                                <div className="space-y-2 pt-2 border-t border-border/40">
                                    <div className="flex justify-between items-start gap-2 text-sm">
                                        <span className="text-muted-foreground shrink-0">Current observation:</span>
                                        <span
                                            className={`font-semibold text-right ${selected.mdiContribution >= 0
                                                ? "text-emerald-600 dark:text-emerald-400"
                                                : "text-amber-600 dark:text-amber-400"
                                                }`}
                                        >
                                            {selected.currentObservation}
                                        </span>
                                    </div>
                                    <div className="flex justify-between items-start gap-2 text-sm">
                                        <span className="text-muted-foreground shrink-0">Monitoring focus:</span>
                                        <span className="text-foreground font-medium text-right text-xs leading-snug max-w-[60%]">
                                            {selected.monitoringFocus}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>

                    </section>
                )}

            <section className="rounded-2xl border border-border bg-card p-6 shadow-sm space-y-4">
                <div>
                    <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                        <Minus size={16} className="text-muted-foreground" />
                        MDI Formula Breakdown
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                        Contribution of each monitored social indicator to the current Mission Drift Index.
                        The selected indicator is highlighted.
                    </p>
                </div>
                <MdiFormulaBreakdown selectedId={selectedId} />
            </section>
        </div>
    )
}
