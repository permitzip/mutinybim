'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search, ShieldCheck } from 'lucide-react'
import type { Command, ModelState } from '@permitzip/bim-kernel'
import { withModelStatePacks } from '@permitzip/bim-kernel/packs'
import {
  ALL_RULES,
  activeLintRules,
  inspectLintRules,
  type LintConfig,
  type RuleConfigEntry,
  type RuleOverrideMap,
} from '@permitzip/bim-lint'
import { Badge } from '../../ui/badge'
import { Input } from '../../ui/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemHeader, ItemTitle } from '../../ui/item'
import { Switch } from '../../ui/switch'

/**
 * Inspectable active lint rules panel inside CoordinationPane:
 * shows every configured rule, its source (Kernel vs Add-on), severity,
 * active parameter/enablement overrides, and a Strict Provenance Enforcement
 * policy toggle.
 */

const SEVERITY_VARIANT = { error: 'destructive', warning: 'secondary', info: 'outline' } as const

export interface LintRulesPanelProps {
  readonly config: LintConfig & { readonly rule_overrides?: RuleOverrideMap }
  readonly onConfigChange: (next: LintConfig) => void
  readonly model: ModelState | null
  /** Optional explicit callback when the engineer toggles strict provenance enforcement. */
  readonly onToggleStrictProvenance?: (enabled: boolean) => void
  /** Optional command submit fallback to execute `set_strict_provenance` directly on the open model. */
  readonly submit?: (command: Command, undoLabel: string) => string | null
  readonly canEdit?: boolean
  readonly blockedReason?: string
}

function formatParams(params: RuleConfigEntry['params']): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join(',') : String(v)}`)
    .join(', ')
}

export function LintRulesPanel({
  config,
  onConfigChange,
  model,
  onToggleStrictProvenance,
  submit,
  canEdit = true,
  blockedReason,
}: LintRulesPanelProps) {
  const [query, setQuery] = useState('')
  const [localStrict, setLocalStrict] = useState<boolean | null>(null)
  const [strictError, setStrictError] = useState<string | null>(null)

  const modelStrict = model?.settings.strictProvenance === true
  useEffect(() => {
    setLocalStrict(null)
  }, [modelStrict])

  const strictProvenance = localStrict ?? modelStrict

  const entries = useMemo(() => {
    const builtinIds = new Set(ALL_RULES.map((r) => r.id))
    const all = model ? withModelStatePacks(model, () => activeLintRules()) : activeLintRules()
    return inspectLintRules(all, config, builtinIds)
  }, [model, config])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return entries
    return entries.filter(
      (e) =>
        e.id.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.pack.toLowerCase().includes(q) ||
        e.source.includes(q),
    )
  }, [entries, query])

  const activeCount = entries.filter((e) => e.enabled).length
  const kernelCount = entries.filter((e) => e.source === 'kernel').length
  const addonCount = entries.length - kernelCount
  const overrideCount = entries.filter((e) => e.hasOverride || config.disabled_rules.includes(e.id)).length

  const toggleRule = (ruleId: string, nextEnabled: boolean) => {
    const nextDisabled = nextEnabled
      ? config.disabled_rules.filter((id) => id !== ruleId)
      : [...new Set([...config.disabled_rules, ruleId])]
    onConfigChange({ ...config, disabled_rules: nextDisabled })
  }

  const handleToggleStrict = (next: boolean) => {
    setStrictError(null)
    if (onToggleStrictProvenance) {
      setLocalStrict(next)
      onToggleStrictProvenance(next)
      return
    }
    if (submit) {
      const refusal = submit(
        { type: 'set_strict_provenance', enabled: next },
        next ? 'Enable strict provenance enforcement' : 'Disable strict provenance enforcement',
      )
      if (refusal) {
        setStrictError(refusal)
        return
      }
      setLocalStrict(next)
      return
    }
    setLocalStrict(next)
  }

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Configured lint rules" data-testid="lint-rules-panel">
      <div
        className={`flex items-start justify-between gap-3 rounded-md border p-2.5 ${
          strictProvenance ? 'border-primary/50 bg-primary/5' : 'bg-muted/30'
        }`}
        data-testid="strict-provenance-row"
        data-strict-active={strictProvenance ? 'true' : 'false'}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <ShieldCheck className={`size-3.5 ${strictProvenance ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden />
            <span className="text-xs font-medium">Strict provenance enforcement</span>
            <Badge variant={strictProvenance ? 'default' : 'outline'} data-testid="strict-provenance-status">
              {strictProvenance ? 'On' : 'Off'}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {strictProvenance
              ? 'Active: edits to elements or systems governed by an active decision require superseding or explicitly overriding that determination.'
              : 'Refuse edits to elements or systems governed by an active decision unless the edit supersedes or explicitly overrides it.'}
          </p>
          {strictError ? (
            <p className="mt-1 text-xs text-destructive" role="alert">
              {strictError}
            </p>
          ) : null}
        </div>
        <Switch
          checked={strictProvenance}
          disabled={!canEdit}
          aria-label="Strict provenance enforcement"
          title={!canEdit && blockedReason ? blockedReason : 'Toggle strict provenance enforcement'}
          onCheckedChange={handleToggleStrict}
          data-testid="strict-provenance-toggle"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="lint-rules-summary">
        <Badge variant="secondary">
          {activeCount} / {entries.length} active
        </Badge>
        <Badge variant="outline">{kernelCount} kernel</Badge>
        <Badge variant="outline">{addonCount} add-on</Badge>
        {overrideCount > 0 ? <Badge variant="default">{overrideCount} overridden</Badge> : null}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" aria-hidden />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter rules by id, pack, or source…"
          aria-label="Filter lint rules"
          className="h-8 pl-8 text-xs"
          data-testid="lint-rules-filter"
        />
      </div>

      <ItemGroup className="max-h-80 gap-1.5 overflow-y-auto pr-1" data-testid="lint-rules-list">
        {filtered.map((entry) => {
          const paramsText = formatParams(entry.params)
          const isDisabledOverride = config.disabled_rules.includes(entry.id)
          const showOverrideBadge = entry.hasOverride || isDisabledOverride
          return (
            <Item
              key={entry.id}
              variant={entry.enabled ? 'outline' : 'muted'}
              size="sm"
              data-testid={`lint-rule-row-${entry.id}`}
              data-source={entry.source}
              data-enabled={entry.enabled ? 'true' : 'false'}
            >
              <ItemHeader className="min-w-0 flex-wrap gap-1.5">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <ItemTitle className="font-mono text-xs">{entry.id}</ItemTitle>
                  <Badge variant={entry.source === 'kernel' ? 'outline' : 'secondary'} className="text-[10px]">
                    {entry.source === 'kernel' ? 'Kernel' : `Add-on · ${entry.pack}`}
                  </Badge>
                  <Badge variant={SEVERITY_VARIANT[entry.severity]} className="text-[10px]">
                    {entry.severity}
                  </Badge>
                  {showOverrideBadge ? (
                    <Badge variant="default" className="text-[10px]" data-testid={`lint-rule-override-${entry.id}`}>
                      {isDisabledOverride ? 'Disabled' : entry.severity !== entry.defaultSeverity ? `Severity: ${entry.severity}` : 'Overridden'}
                    </Badge>
                  ) : null}
                </span>
                <ItemActions className="ml-auto">
                  <Switch
                    checked={entry.enabled}
                    aria-label={`Enable rule ${entry.id}`}
                    onCheckedChange={(checked) => toggleRule(entry.id, checked)}
                    data-testid={`lint-rule-switch-${entry.id}`}
                  />
                </ItemActions>
              </ItemHeader>
              <ItemContent className="min-w-0 basis-full">
                <ItemDescription className="line-clamp-none text-xs">{entry.title}</ItemDescription>
                {paramsText ? (
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground" data-testid={`lint-rule-params-${entry.id}`}>
                    Overrides: {paramsText}
                  </p>
                ) : null}
              </ItemContent>
            </Item>
          )
        })}
        {filtered.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">No configured rules match &ldquo;{query}&rdquo;.</p>
        ) : null}
      </ItemGroup>
    </section>
  )
}
