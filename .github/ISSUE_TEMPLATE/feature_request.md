---
name: Feature Request
about: Propose a new gameplay mechanic, UI improvement, or architectural enhancement
title: "feat: "
labels: enhancement
assignees: ""
---

## Problem or Motivation
What gameplay experience, engineering gap, or performance issue does this address?

## Proposed Solution
Describe the proposed behavior cleanly across frontend, backend/API, or database layers.

## Performance & Compatibility Considerations
- Does this add per-frame allocations inside `requestAnimationFrame`?
- Does it preserve offline-first `localStorage` fallback compatibility?
- Which viewports (`desktop`, `tablet`, `mobile-portrait`, `mobile-landscape`) are affected?

## Acceptance Criteria
- [ ] Modular ES module structure with clean `dispose()` lifecycle
- [ ] Covered by automated `node --test` unit/integration tests
- [ ] Verified cleanly via `npm run build && npm test`
