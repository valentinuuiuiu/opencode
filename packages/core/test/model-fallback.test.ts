import { AIError } from "@opencode/ai/effect"
import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { ModelFallback } from "@opencode/core/model-fallback"
import { ModelRetry } from "@opencode/core/model-retry"

const freeLimitError = new AIError({
  reason: {
    _tag: "QuotaExceeded",
    message:
      '{"type":"error","error":{"type":"FreeUsageLimitError","message":"Free usage limit reached. Free models work in OpenCode"}}',
  },
})

const rateLimitFreeError = new AIError({
  reason: {
    _tag: "RateLimit",
    message: "FreeUsageLimitError: Free usage limit reached",
  },
})

const transientRateLimit = new AIError({
  reason: { _tag: "RateLimit", message: "Too many requests, retry shortly" },
})

const nonRetryableError = new AIError({
  reason: { _tag: "ContentFilter", message: "content filtered" },
})

describe("ModelRetry.isFreeUsageLimit", () => {
  it("matches classified QuotaExceeded FreeUsageLimitError payload", () => {
    expect(ModelRetry.isFreeUsageLimit(freeLimitError)).toBe(true)
  })

  it("matches RateLimit FreeUsageLimitError payload", () => {
    expect(ModelRetry.isFreeUsageLimit(rateLimitFreeError)).toBe(true)
  })

  it("does not match transient rate limits", () => {
    expect(ModelRetry.isFreeUsageLimit(transientRateLimit)).toBe(false)
  })
})

describe("ModelFallback", () => {
  it("falls back on FreeUsageLimitError", async () => {
    const tried: string[] = []
    const value = await Effect.runPromise(
      ModelFallback.runWithFallback("opencode/big-pickle", ["openai/gpt-4.1-mini"], (model) => {
        tried.push(model)
        return model === "opencode/big-pickle" ? Effect.fail(freeLimitError) : Effect.succeed(`ok:${model}`)
      }),
    )
    expect(value).toBe("ok:openai/gpt-4.1-mini")
    expect(tried).toEqual(["opencode/big-pickle", "openai/gpt-4.1-mini"])
  })

  it("does not fall back on non-retryable content filter errors", async () => {
    const tried: string[] = []
    const err = await Effect.runPromise(
      ModelFallback.runWithFallback("opencode/big-pickle", ["openai/gpt-4.1-mini"], (model) => {
        tried.push(model)
        return Effect.fail(nonRetryableError)
      }).pipe(Effect.flip),
    )
    expect(err).toBe(nonRetryableError)
    expect(tried).toEqual(["opencode/big-pickle"])
  })

  it("short-circuits ModelRetry.policy on FreeUsageLimitError", async () => {
    const decision = await Effect.runPromise(
      Effect.gen(function* () {
        const decide = yield* ModelRetry.policy
        return yield* decide({ cause: freeLimitError, retry: true })
      }),
    )
    expect(decision).toBeUndefined()
  })

  it("re-throws original error when fallback chain is empty", async () => {
    const err = await Effect.runPromise(
      ModelFallback.runWithFallback("opencode/big-pickle", [], () => Effect.fail(freeLimitError)).pipe(Effect.flip),
    )
    expect(err).toBe(freeLimitError)
  })
})
