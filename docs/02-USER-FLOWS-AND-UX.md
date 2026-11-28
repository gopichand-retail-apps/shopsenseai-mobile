# User flows

```mermaid
flowchart TD
  A[Sign in] --> B[Select assigned store]
  B --> C[Search and refine]
  C --> D[Open product evidence]
  B --> E[Steward adds a product]
  E --> F{Durable receipt}
  F -->|Committed| D
  F -->|Unknown outcome| G[Keep entry and retry with same operation ID]
  G --> F
```

Sign-in precedes all catalog access. An empty catalog suggests adding a product to a steward. An associate sees the same catalog without the write control. Back from detail reloads the current search. Network errors keep typed filters and offer a retry. A paused write can be opened by its original steward on Add product after app restart. The app checks membership again before each attempt.

[Screen design](SCREEN-DESIGN-SPEC.md)
