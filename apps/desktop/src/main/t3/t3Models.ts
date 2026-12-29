import { z } from 'zod'
import { CHAT_EFFORTS, type ChatEffort, type ChatModel } from '../../shared/api'

const optionSchema = z.object({
  id: z.string(),
  type: z.string(),
  role: z.string().optional(),
  options: z.array(z.object({ id: z.string() })).optional(),
})
const modelSchema = z.object({
  slug: z.string(),
  name: z.string(),
  aliases: z.array(z.string()).default([]),
  isDefault: z.boolean().default(false),
  capabilities: z.object({ optionDescriptors: z.array(optionSchema).default([]) }).nullish(),
})
const providerSchema = z.object({
  instanceId: z.string(),
  driver: z.string(),
  enabled: z.boolean(),
  installed: z.boolean(),
  models: z.array(modelSchema),
})
export type T3Provider = z.infer<typeof providerSchema>
type T3Model = T3Provider['models'][number]

/** What `server.getConfig` says that the Chat needs. */
export const configSchema = z.object({
  providers: z.array(providerSchema),
})
export type T3Config = z.infer<typeof configSchema>

export const modelSelectionSchema = z.object({
  instanceId: z.string(),
  model: z.string(),
  options: z.array(z.object({ id: z.string(), value: z.union([z.string(), z.boolean()]) })).optional(),
})
export type T3ModelSelection = z.infer<typeof modelSelectionSchema>

/** T3's Claude: the one Provider the Chat offers until Feature 261. */
export const claudeIn = (config: T3Config): T3Provider | undefined =>
  config.providers.filter((provider) => provider.driver === 'claudeAgent' && provider.enabled).sort((a, b) => Number(b.instanceId === 'claudeAgent') - Number(a.instanceId === 'claudeAgent'))[0]

/** The model's setting for how hard it thinks. */
const effortOption = (model: T3Model) => model.capabilities?.optionDescriptors.find((option) => option.type === 'select' && (option.id === 'effort' || option.role === 'reasoning'))

const effortLevels = (model: T3Model): ChatEffort[] => CHAT_EFFORTS.filter((level) => effortOption(model)?.options?.some((option) => option.id === level))

export const defaultModel = (provider: T3Provider): T3Model | undefined => provider.models.find((model) => model.isDefault) ?? provider.models[0]

/** T3's models as the Chat lists them, the default first. */
export function chatModels(provider: T3Provider): ChatModel[] {
  const first = defaultModel(provider)
  return [...provider.models].sort((a, b) => Number(b === first) - Number(a === first)).map((model) => {
    const levels = effortLevels(model)
    return { value: model.slug, displayName: model.name, description: model.slug, ...(levels.length > 0 ? { effortLevels: levels } : {}) }
  })
}

/** What the user chose in the Chat. An effort of null is the model's default; undefined leaves the thread's. */
export interface ModelChoice {
  model?: string
  effort?: ChatEffort | null
}

/** What to send for the Chat's choice in a thread that now has `current`; undefined when there is nothing to change. */
export function selectionFor(provider: T3Provider, choice: ModelChoice, current: T3ModelSelection): T3ModelSelection | undefined {
  if (choice.model === undefined && choice.effort === undefined) return undefined
  const slug = choice.model ?? current.model
  // Settings may hold Claude Code's own name for a model, such as `sonnet`; T3 takes any name, so an unknown one would only fail in the turn.
  const model = provider.models.find((each) => each.slug === slug || each.aliases.includes(slug)) ?? defaultModel(provider)
  if (!model) return undefined
  const option = effortOption(model)
  const same = provider.instanceId === current.instanceId && model.slug === current.model
  const kept = same ? (current.options ?? []).filter(({ id }) => choice.effort === undefined || id !== option?.id) : []
  const chosen = option && choice.effort && effortLevels(model).includes(choice.effort) ? [{ id: option.id, value: choice.effort }] : []
  const options = [...kept, ...chosen]
  const selection = { instanceId: provider.instanceId, model: model.slug, ...(options.length > 0 ? { options } : {}) }
  return JSON.stringify(selection) === JSON.stringify(current) ? undefined : selection
}
