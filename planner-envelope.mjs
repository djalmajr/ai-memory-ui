// Planner envelope adapter for `e2e explore`.
//
// The explore planner runs as an agent.extract call: the runner asks for the
// envelope { found, value, missing } with the plan inside `value`, while the
// planning instruction ends with "Respond with ... {"decision": ...}", a
// top-level shape. Some models (seen with Qwen4-35B-A3B) reason the plan, and
// under strict structured output answer
// { "found": false, "value": null, "missing": null }. Two such answers in a row
// end the exploration as `aborted` (upstream: e2e-inc/e2e#3195).
//
// For the planner's calls only (the next-step plan and the closing
// assessment), this wrapper asks the model for the plan object itself (the
// non-null branch of `value`) and wraps the answer back into
// { found: true, value, missing: null } before the runner validates it. Every
// other call, including any other agent.extract in a shared config, passes
// through untouched.
//
// Set E2E_PLANNER_ENVELOPE=off to disable it without editing the config.

// The runner writes the instruction as "<instruction>\n<text>" in the user
// message (@e2e-dev/core buildPrompt). Matching the block, and only user
// messages, keeps the phrase in `context` (system message) or on screen from
// turning another call into a planning call.
const PLANNER_INSTRUCTIONS = [
  '<instruction>\nPlan the next step of an exploratory test run',
  '<instruction>\nFinish an exploratory test run',
]
const PLAN_FIELDS = ['decision', 'instruction', 'summary', 'title']

function promptText(prompt) {
  const texts = []
  for (const message of prompt ?? []) {
    if (message.role !== 'user') continue
    if (typeof message.content === 'string') texts.push(message.content)
    else for (const part of message.content ?? []) if (part.type === 'text') texts.push(part.text)
  }
  return texts.join('\n')
}

// The plan schema inside the extract envelope, or null when the schema is not
// an envelope whose `value` is "<object> or null".
function planSchemaOf(schema) {
  const props = schema?.properties
  if (schema?.type !== 'object' || !props?.found || !props?.value || !props?.missing) return null
  const branches = props.value.anyOf ?? []
  const plan = branches.find((branch) => branch?.type !== 'null')
  if (!plan || branches.length !== 2) return null
  const fields = Object.keys(plan.properties ?? {}).sort()
  if (fields.join() !== PLAN_FIELDS.join()) return null
  const { definitions, $defs } = schema
  return { ...plan, ...(definitions ? { definitions } : {}), ...($defs ? { $defs } : {}) }
}

function isPlanningCall(options) {
  const rf = options.responseFormat
  if (rf?.type !== 'json' || planSchemaOf(rf.schema) === null) return false
  const text = promptText(options.prompt)
  return PLANNER_INSTRUCTIONS.some((marker) => text.includes(marker))
}

function wrapText(text) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return text // leave it to the runner's own validation and repair
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return text
  if ('found' in value && 'value' in value) return text // already an envelope
  return JSON.stringify({ found: true, value, missing: null })
}

export function withPlannerEnvelope(model) {
  if (process.env.E2E_PLANNER_ENVELOPE === 'off') return model
  return {
    specificationVersion: model.specificationVersion,
    provider: model.provider,
    modelId: model.modelId,
    get supportedUrls() {
      return model.supportedUrls
    },
    doGenerate: async (options) => {
      if (!isPlanningCall(options)) return model.doGenerate(options)
      const rf = options.responseFormat
      const result = await model.doGenerate({ ...options, responseFormat: { ...rf, schema: planSchemaOf(rf.schema) } })
      return {
        ...result,
        content: result.content.map((part) => (part.type === 'text' ? { ...part, text: wrapText(part.text) } : part)),
      }
    },
    // The runner's judgments use generateText; streaming passes through.
    doStream: (options) => model.doStream(options),
  }
}
