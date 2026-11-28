# Product requirements

A steward starts with an empty scoped catalog and creates a product with a SKU, name, unit, USD price and optional aisle. An associate selects an assigned store and retrieves the same committed facts, including after API and app restart. The system shows the source, pricing unit, update time and unknown availability. Exact lookup canonicalizes SKU case without falling back to text. The server gates every search, detail and creation by an active identity and store membership.

P0 covers local manual entry and deterministic search. P1 adds authorized corrections, lifecycle, filters and source freshness in the approved data ownership model. P2 considers provider output and optional voice/history only through the handoff’s gates.

[Requirement-level progress](REQUIREMENTS-TRACEABILITY.md) · [Approved V3 source](handoff/04_REACT_NATIVE_SHOPSENSE_AI.md)
