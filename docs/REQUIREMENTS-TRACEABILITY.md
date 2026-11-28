# Requirements traceability

| Requirement | P0 implementation and evidence                                                                                                                       | Remaining gate                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| SS-01       | Scoped manual entry, exact/name search, price filtering, provenance and versioned correction/archive. Tested on SQLite and walked through on Android | Catalog import, broader filters and a trusted availability source                 |
| SS-02       | Existing provider route reviewed from original source. Local mobile runtime makes zero provider calls                                                | Verified account, eligibility/budget, approved provider deployment                |
| SS-03       | Session-derived store membership, role guard and typed lookup. Denial and stable evidence verified with real local storage                           | Grounded evaluator and provider-specific adversarial cases                        |
| SS-04       | Query and product data stay transient. Command recovery data is scoped OS-backed state. Standard mode shown                                          | Optional conversation persistence and deletion, assisted error and quota behavior |
| SS-05       | Search refinements, native result/detail and cancellation of superseded requests                                                                     | Authorized deep links and full assistive technology validation                    |
| Ops P0      | Repeatable SQLite setup, receipt replay and isolated backup recovery                                                                                 | Broader restore rehearsal, support and owner retention policy                     |
| Native      | Android development build and cross-platform source export in [release evidence](RELEASE-EVIDENCE.md)                                                | iOS native, physical device, signed release and upgrade                           |

[Acceptance](06-TEST-AND-ACCEPTANCE.md) · [V3 source](handoff/04_REACT_NATIVE_SHOPSENSE_AI.md)
