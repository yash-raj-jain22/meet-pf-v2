# Meridian Design System Specification

## Brand & Tone
- **Name:** Meridian
- **Personality:** Calm, crisp, human-centered, approachable yet precision-engineered.
- **Visual Direction:** Soft elevation, generous whitespace outside meetings, focused low-glare studio canvas inside meetings.

## Theme Tokens (Independent Light & Dark Palettes)

### Light Theme (Primary)
- `--bg-canvas`: `#F7F9FC` (soft cool neutral page ground)
- `--bg-surface`: `#FFFFFF` (cards, panels, toolbars)
- `--bg-surface-subtle`: `#F1F5F9` (secondary wells, hover washes)
- `--bg-stage`: `#F1F4F9` (pre-join / light stage backdrop)
- `--border-subtle`: `#E2E8F0`
- `--border-strong`: `#CBD5E1`
- `--text-primary`: `#0F172A`
- `--text-secondary`: `#475569`
- `--text-muted`: `#64748B`
- `--accent-primary`: `#2563EB` (Cobalt Blue)
- `--accent-hover`: `#1D4ED8`
- `--accent-soft`: `#EFF6FF`
- `--accent-indigo`: `#4F46E5`
- `--danger`: `#DC2626`
- `--success`: `#16A34A`
- `--warning`: `#D97706`

### Dark Theme (Secondary — Independently Tuned)
- `--bg-canvas`: `#111317` (deep charcoal low-eye-strain room background)
- `--bg-surface`: `#1A1D24` (elevated sheets & side panels)
- `--bg-surface-subtle`: `#232730` (control wells & tile backgrounds)
- `--bg-stage`: `#0B0D10` (video stage backdrop)
- `--border-subtle`: `#2B303B`
- `--border-strong`: `#3A4150`
- `--text-primary`: `#F1F5F9`
- `--text-secondary`: `#CBD5E1`
- `--text-muted`: `#94A3B8`
- `--accent-primary`: `#3B82F6`
- `--accent-hover`: `#60A5FA`
- `--accent-soft`: `rgba(59, 130, 246, 0.14)`
- `--accent-indigo`: `#6366F1`
- `--danger`: `#EF4444`
- `--success`: `#22C55E`
- `--warning`: `#F59E0B`

## Typography
- **UI Sans:** `'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif`
- **Monospace (Meeting codes, diagnostics):** `'JetBrains Mono', ui-monospace, monospace`
- **Scale:** Display `2.25rem/1.15`, H1 `1.5rem/1.25`, H2 `1.25rem/1.3`, Body `0.9375rem/1.5`, Caption `0.75rem/1.4`.

## Radii, Spacing & Motion
- **Radii:** `--radius-sm: 8px`, `--radius-md: 12px`, `--radius-lg: 16px`, `--radius-xl: 24px`, `--radius-pill: 9999px`
- **Shadows (Light / Dark calibrated):** soft ambient shadows without harsh black outlines.
- **Motion Durations:** `--motion-fast: 140ms`, `--motion-base: 220ms`, `--motion-slow: 320ms`, `--ease-standard: cubic-bezier(0.2, 0.8, 0.2, 1)`.
- **Focus Ring:** `2px solid var(--accent-primary)` with `2px` offset for accessible keyboard navigation.
