export * as ModelFallback from "./model-fallback.js"

import { AIError } from "@opencode/ai/effect"
import { Effect } from "effect"
import { isCertificateFailure, isFreeUsageLimit } from "./model-retry.js"

/** Whether an error should advance to the next configured fallback model. */
export const shouldFallback = (error: AIError): boolean => {
  if (isCertificateFailure(error.reason)) return false
  if (isFreeUsageLimit(error)) return true
  const tag = error.reason._tag
  if (tag === "QuotaExceeded" || tag === "RateLimit" || tag === "Timeout") return true
  if (tag === "Provider") {
    const status = (error.reason as { readonly status?: number }).status
    return status !== undefined && status >= 500
  }
  return false
}

/**
 * Run a model call with an ordered fallback chain. Only quota/rate-limit, timeout, and 5xx provider
 * failures advance to the next model; certificate and content-filter errors surface immediately.
 */
export const runWithFallback = <M, A, R>(
  primary: M,
  fallbacks: ReadonlyArray<M>,
  run: (model: M) => Effect.Effect<A, AIError, R>,
): Effect.Effect<A, AIError, R> =>
  Effect.gen(function* () {
    const candidates = [primary, ...fallbacks]
    let last: AIError | undefined
    for (let i = 0; i < candidates.length; i++) {
      const result = yield* Effect.result(run(candidates[i]!))
      if (result._tag === "Success") return result.success
      last = result.failure
      if (i === candidates.length - 1 || !shouldFallback(last)) return yield* last
    }
    return yield* last!
  })
