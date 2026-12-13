'use client'

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, Check, ChevronDown, Loader2, X } from 'lucide-react'
import { applyYearFilter, getYearOptions } from '@/app/actions'
import { MONTH_NAMES, fiscalYearLabel, fiscalYearRange, fiscalYearOf } from '@/utils/fiscal'

const POPOVER_W = 336 // px, desktop popover width
const GAP = 8 // px, space between trigger and popover / screen edge

// selected: null = "All time", otherwise the years currently applied
export default function YearFilter({
  selected,
  carry = false,
  variant = 'pill',
  startMonth = 1,
  label,
}: {
  selected: (number | string)[] | null
  carry?: boolean
  startMonth?: number // first month of the financial year (1 = January)
  // pill: small chip for toolbars. card: a stat-card style block (label + value) for dashboards
  variant?: 'pill' | 'card'
  label?: string
}) {
  const applied = (selected ?? []).map(String)
  const isActive = applied.length > 0

  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string[]>(applied)
  const [draftCarry, setDraftCarry] = useState<boolean>(carry)
  const [options, setOptions] = useState<string[] | null>(null)
  const [pending, start] = useTransition()
  const [desktop, setDesktop] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null)

  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const describe = (sel: string[], withCarry: boolean) => {
    if (sel.length === 0) return 'All time'
    const years = [...sel].sort((a, b) => Number(a) - Number(b))
    const base =
      years.length <= 2 ? years.map((y) => fiscalYearLabel(y, startMonth)).join(', ') : `${years.length} years`
    return withCarry ? `${base} + opening` : base
  }

  // Load the list of years the first time the picker opens
  useEffect(() => {
    if (!open || options) return
    getYearOptions()
      .then(setOptions)
      .catch(() => {
        const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Karachi' })
        const y = fiscalYearOf(today, startMonth)
        setOptions([y + 1, y, y - 1].map(String))
      })
  }, [open, options, startMonth])

  // Desktop = anchored popover, phone = bottom sheet
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 640px)')
    const update = () => setDesktop(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])

  // Keep the popover next to the trigger and inside the screen
  useLayoutEffect(() => {
    if (!open || !desktop) return
    const place = () => {
      const r = triggerRef.current?.getBoundingClientRect()
      if (!r) return
      const vw = window.innerWidth
      const vh = window.innerHeight
      const left = Math.min(Math.max(GAP, r.right - POPOVER_W), vw - POPOVER_W - GAP)
      // Always open below the trigger. If the content grows, it scrolls instead of moving.
      const top = Math.max(GAP, Math.min(r.bottom + GAP, vh - 360 - GAP))
      setPos({ top, left, maxHeight: vh - top - GAP })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, desktop])

  // Escape closes; the page behind the bottom sheet does not scroll
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !pending && setOpen(false)
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    if (!desktop) document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, desktop, pending])

  const openPicker = () => {
    setDraft(applied)
    setDraftCarry(carry)
    setPos(null)
    setOpen(true)
  }

  const toggleYear = (y: string) =>
    setDraft((d) => (d.includes(y) ? d.filter((x) => x !== y) : [...d, y]))

  const effectiveCarry = draft.length > 0 && draftCarry
  const unchanged =
    [...draft].sort().join() === [...applied].sort().join() && effectiveCarry === (isActive && carry)

  const apply = () => {
    if (unchanged) return setOpen(false)
    start(async () => {
      try {
        await applyYearFilter(draft, effectiveCarry)
      } finally {
        setOpen(false)
      }
    })
  }

  const clearFilter = () =>
    start(async () => {
      await applyYearFilter([], false)
    })

  const years = Array.from(new Set([...(options ?? []), ...applied])).sort(
    (a, b) => Number(b) - Number(a)
  )

  const panel = (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Choose financial year"
      style={desktop ? { top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: POPOVER_W, maxHeight: pos?.maxHeight } : undefined}
      className={
        desktop
          ? 'yf-pop fixed z-50 flex flex-col rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-2xl outline-none'
          : 'yf-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-3xl bg-white px-5 pt-3 shadow-2xl outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))]'
      }
    >
      {!desktop && <div className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-gray-200" />}

      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-[#131924]">Financial year</h3>
          <p className="mt-0.5 text-xs text-gray-500">Choose which entries the balances are based on.</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={pending}
          aria-label="Close"
          className="-mr-1.5 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600"
        >
          <X size={18} />
        </button>
      </div>

      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {/* All time */}
        <button
          type="button"
          onClick={() => setDraft([])}
          aria-pressed={draft.length === 0}
          className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-sm font-bold transition-colors ${draft.length === 0
              ? 'border-[#131924] bg-[#131924] text-white'
              : 'border-[#E5E7EB] bg-white text-gray-700 hover:bg-gray-50'
            }`}
        >
          All time
          {draft.length === 0 && <Check size={16} strokeWidth={3} />}
        </button>

        <p className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
          Or pick one or more years
        </p>

        <div className="max-h-52 sm:max-h-36 divide-y divide-[#E5E7EB] overflow-y-auto rounded-xl border border-[#E5E7EB]">
          {options === null && applied.length === 0
            ? [0, 1, 2].map((i) => <div key={i} className="h-11 animate-pulse rounded-xl bg-gray-100" />)
            : years.map((y) => {
              const on = draft.includes(y)
              return (
                <button
                  key={y}
                  type="button"
                  onClick={() => toggleYear(y)}
                  aria-pressed={on}
                  className={`flex h-11 sm:h-9 w-full shrink-0 items-center justify-between px-4 text-sm font-semibold tabular-nums transition-colors hover:bg-gray-50 ${on ? 'text-[#131924]' : 'text-gray-600'}`}
                >
                  {fiscalYearLabel(y, startMonth)}
                  {on && <Check size={16} strokeWidth={3} />}
                </button>
              )
            })}
        </div>

        {startMonth !== 1 && years.length > 0 && (
          <p className="mt-3 text-xs text-gray-500">
            Each year runs {MONTH_NAMES[startMonth - 1]} to {MONTH_NAMES[startMonth === 1 ? 11 : startMonth - 2]}.
          </p>
        )}

        {/* Carry forward switch (only meaningful together with specific years) */}
        {draft.length > 0 && (
          <button
            type="button"
            role="switch"
            aria-checked={draftCarry}
            onClick={() => setDraftCarry((v) => !v)}
            className="mt-4 flex w-full items-center justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-left"
          >
            <span>
              <span className="block text-sm font-bold text-[#131924]">Carry forward earlier balance</span>
              <span className="mt-0.5 block text-xs text-gray-500">
                Start from what was owed before the earliest selected year.
              </span>
            </span>
            <span
              className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${draftCarry ? 'bg-[#131924]' : 'bg-gray-300'
                }`}
            >
              <span
                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${draftCarry ? 'left-[22px]' : 'left-0.5'
                  }`}
              />
            </span>
          </button>
        )}
      </div>

      <div className="mt-4 shrink-0 border-t border-[#E5E7EB] pt-3">
        <p className="mb-3 text-xs text-gray-500">
          Showing: <span className="font-bold text-[#131924]">{describe(draft, effectiveCarry)}</span>
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={pending}
            className="flex-1 rounded-xl border border-[#E5E7EB] px-4 py-3 text-sm font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={apply}
            disabled={pending}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#131924] px-4 py-3 text-sm font-bold text-white hover:bg-gray-800 disabled:opacity-60"
          >
            {pending && <Loader2 size={16} className="animate-spin" />}
            Apply
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {variant === 'card' ? (
        /* Card trigger: same look as the Active / Closed / Outstanding cards */
        <div
          className="flex h-full w-full items-stretch overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-sm transition-all hover:border-[#131924] sm:min-w-[230px]"
        >
          <button
            ref={triggerRef}
            type="button"
            onClick={openPicker}
            aria-haspopup="dialog"
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-3 p-4 text-left sm:p-5"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-bold text-gray-900 sm:text-lg">
                {describe(applied, isActive && carry)}
              </span>
              <span className="mt-1 block text-[11px] font-medium text-gray-500 sm:text-xs">Financial year</span>
            </span>
            <ChevronDown
              size={18}
              className={`shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </button>
          {isActive && (
            <button
              type="button"
              onClick={clearFilter}
              disabled={pending}
              aria-label="Show all time"
              title="Show all time"
              className="flex items-center border-l border-[#E5E7EB] px-3.5 text-gray-400 hover:bg-gray-50 hover:text-gray-700 disabled:opacity-60"
            >
              {pending ? <Loader2 size={16} className="animate-spin" /> : <X size={16} />}
            </button>
          )}
        </div>
      ) : (
        /* Pill trigger: a filter chip. Dark = a year filter is active, white = All time. */
        <div
          className={`inline-flex max-w-full items-stretch overflow-hidden rounded-xl border shadow-sm transition-colors ${isActive ? 'border-[#131924] bg-[#131924] text-white' : 'border-[#E5E7EB] bg-white text-[#131924]'
            }`}
        >
          <button
            ref={triggerRef}
            type="button"
            onClick={openPicker}
            aria-haspopup="dialog"
            aria-expanded={open}
            className={`flex min-w-0 items-center gap-2 px-3.5 py-2 text-sm font-bold transition-colors active:scale-[0.98] ${isActive ? 'hover:bg-white/10' : 'hover:bg-gray-50'
              }`}
          >
            <CalendarDays size={16} className={`shrink-0 ${isActive ? 'text-white/70' : 'text-gray-400'}`} />
            {label && (
              <span className={`shrink-0 font-medium ${isActive ? 'text-white/75' : 'text-gray-500'}`}>
                {label}
              </span>
            )}
            <span className="truncate">{describe(applied, isActive && carry)}</span>
            <ChevronDown
              size={16}
              className={`shrink-0 transition-transform ${isActive ? 'text-white/70' : 'text-gray-400'} ${open ? 'rotate-180' : ''
                }`}
            />
          </button>
          {isActive && (
            <button
              type="button"
              onClick={clearFilter}
              disabled={pending}
              aria-label="Show all time"
              title="Show all time"
              className="flex items-center border-l border-white/20 px-2.5 text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-60"
            >
              {pending ? <Loader2 size={15} className="animate-spin" /> : <X size={15} />}
            </button>
          )}
        </div>
      )}

      {/* Rendered in <body> so no parent can clip it or move it out of place */}
      {open &&
        createPortal(
          <>
            <style>{`
              @keyframes yf-up{from{transform:translateY(28px);opacity:.6}to{transform:none;opacity:1}}
              @keyframes yf-fade{from{opacity:0}to{opacity:1}}
              @keyframes yf-pop{from{transform:translateY(-6px) scale(.98);opacity:0}to{transform:none;opacity:1}}
              .yf-sheet{animation:yf-up .22s ease-out}
              .yf-pop{animation:yf-pop .14s ease-out}
              .yf-scrim{animation:yf-fade .18s ease-out}
              @media (prefers-reduced-motion:reduce){.yf-sheet,.yf-pop,.yf-scrim{animation:none}}
            `}</style>
            <div
              className={`yf-scrim fixed inset-0 z-40 ${desktop ? 'bg-transparent' : 'bg-[#131924]/50'}`}
              onClick={() => !pending && setOpen(false)}
            />
            {panel}
          </>,
          document.body
        )}
    </>
  )
}
