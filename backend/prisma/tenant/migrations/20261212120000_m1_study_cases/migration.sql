-- M1 reliance study: past loans with known outcomes (seeded by scripts/seed-m1-study-cases.ts)
-- CreateTable
CREATE TABLE "study_cases" (
    "id" UUID NOT NULL,
    "case_no" INTEGER NOT NULL,
    "features" JSONB NOT NULL,
    "overdue_prob" DECIMAL(6,4) NOT NULL,
    "risk_band" TEXT NOT NULL,
    "recommendation" TEXT NOT NULL,
    "top_factors" JSONB NOT NULL,
    "actual_overdue" BOOLEAN NOT NULL,
    "ai_correct" BOOLEAN NOT NULL,
    "model_version" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_cases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "study_cases_case_no_key" ON "study_cases"("case_no");

