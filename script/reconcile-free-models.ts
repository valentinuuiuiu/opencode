#!/usr/bin/env bun
/**
 * Reconcile the live free model IDs against
 * packages/ai/src/providers/catalog/opencode.json.
 *
 * Usage:
 *   bun script/reconcile-free-models.ts
 *   bun script/reconcile-free-models.ts --check
 *
 * The live list is fetched from the OpenCode inference models endpoint. The
 * endpoint can be overridden for testing with OPENCODE_FREE_MODELS_URL or
 * --url=<url>.
 *
 * --check exits non-zero when a live free model is missing from the bundled
 * catalog. Catalog entries that are no longer live are reported for review,
 * but do not fail the check because the catalog is generated from models.dev
 * and can contain offerings that are not currently exposed by inference.
 */
import path from "node:path"

const root = path.join(import.meta.dir, "..")
const catalogPath = path.join(root, "packages/ai/src/providers/catalog/opencode.json")
const defaultLiveModelsUrl = "https://opencode.ai/inference/openai/v1/models"

type ModelCost = {
  text?: {
    input?: { price?: unknown }
    output?: { price?: unknown }
  }
}

type Model = {
  id?: unknown
  type?: unknown
  cost?: ModelCost
}

type Catalog = Record<string, Record<string, Model>>

function parseUrlArgument(): string | undefined {
  const argument = process.argv.find((value) => value.startsWith("--url="))
  return argument?.slice("--url=".length)
}

function isFreeModel(model: Model): boolean {
  return model.cost?.text?.input?.price === 0 && model.cost?.text?.output?.price === 0
}

async function loadCatalog(): Promise<Catalog> {
  return (await Bun.file(catalogPath).json()) as Catalog
}

function collectFreeModels(catalog: Catalog): { kind: string; id: string }[] {
  const free: { kind: string; id: string }[] = []

  for (const [kind, models] of Object.entries(catalog)) {
    for (const [id, model] of Object.entries(models)) {
      if (isFreeModel(model)) free.push({ kind, id })
    }
  }

  return free.sort((left, right) => left.id.localeCompare(right.id))
}

async function fetchLiveFreeModels(url: string): Promise<string[]> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Live models request failed: HTTP ${response.status} ${response.statusText}`)
  }

  const payload = (await response.json()) as { data?: unknown }
  if (!Array.isArray(payload.data)) throw new Error("Live models response does not contain a data array")

  return [...new Set(
    payload.data
      .filter((model): model is Model => typeof model === "object" && model !== null)
      .filter((model) => model.type === "chat" && typeof model.id === "string" && isFreeModel(model))
      .map((model) => model.id as string),
  )].sort((left, right) => left.localeCompare(right))
}

async function main() {
  const liveModelsUrl = parseUrlArgument() ?? process.env.OPENCODE_FREE_MODELS_URL ?? defaultLiveModelsUrl
  const catalog = await loadCatalog()
  const catalogFreeModels = collectFreeModels(catalog)
  const catalogFreeIds = new Set(catalogFreeModels.map((model) => model.id))
  const liveFreeIds = await fetchLiveFreeModels(liveModelsUrl)
  const liveFreeIdSet = new Set(liveFreeIds)

  const present = liveFreeIds.filter((id) => catalogFreeIds.has(id))
  const missing = liveFreeIds.filter((id) => !catalogFreeIds.has(id))
  const stale = catalogFreeModels.filter((model) => !liveFreeIdSet.has(model.id))

  console.log("Free model catalog reconciliation")
  console.log("================================")
  console.log(`Live models endpoint:    ${liveModelsUrl}`)
  console.log(`Catalog free models:     ${catalogFreeModels.length}`)
  console.log(`Live free chat models:   ${liveFreeIds.length}`)
  console.log(`Present in catalog:      ${present.length}`)
  console.log(`Missing from catalog:    ${missing.length}`)
  console.log(`Catalog-only for review: ${stale.length}`)
  console.log("")

  console.log("Live free models:")
  for (const id of liveFreeIds) console.log(`  ${catalogFreeIds.has(id) ? "[OK]" : "[MISSING]"} ${id}`)
  console.log("")

  if (stale.length > 0) {
    console.log("Catalog free models not currently in the live list (review; not a failure):")
    for (const model of stale) console.log(`  [REVIEW] ${model.kind}/${model.id}`)
    console.log("")
  }

  const ok = missing.length === 0
  console.log(ok ? "RECONCILIATION: all live free models are present" : "RECONCILIATION: MISMATCH — see missing models above")
  if (process.argv.includes("--check") && !ok) process.exitCode = 1
}

main().catch((error) => {
  console.error(`Reconciliation failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
