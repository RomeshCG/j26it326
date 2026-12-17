import { useEffect, useState } from "react"

import { getOfficerProfile } from "@/lib/api"

import { getOfficerTrustSnapshot } from "./adaptive-explanation"

/** The officer's reliance profile from the backend; until it loads (or if it fails) the balanced style is used. */
export function useOfficerExplanationStyle() {
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    getOfficerProfile()
      .then((p) => !cancelled && setProfile(p))
      .catch((e) => !cancelled && setError(e?.message || "Profile unavailable"))
    return () => {
      cancelled = true
    }
  }, [version])

  const trust = getOfficerTrustSnapshot(profile)
  const refresh = () => setVersion((v) => v + 1)
  return { styleId: trust.explanationStyle.id, trust, profile, error, refresh }
}
