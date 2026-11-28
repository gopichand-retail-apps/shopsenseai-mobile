# P0 screen design

| Screen    | Layout and primary interaction                                                                                   | Failure and recovery                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Sign in   | Local workspace label, short intro, native username and secured password fields. Submit opens assigned locations | Retain username and input on error. Retry connection                                                  |
| Locations | Assigned stores in a vertical list, sign out after them                                                          | Explain zero grants. Membership revalidates on resume                                                 |
| Search    | Selected store, query, exact/name mode, optional max USD price and search. Steward sees Add product              | Empty catalog, no match and network failure have distinct states. Never show stale stock claims       |
| Create    | SKU, name, price, unit, optional aisle. Save explicitly commits one record                                       | Focus the first invalid input. A pending write locks its payload until the same command is reconciled |
| Product   | Name, SKU, currency, unit, aisle, availability, source and as-of grouped in native cards                         | A stale or unauthorized read returns the corresponding status and offers retry                        |

Below 840 logical units the search controls sit above the virtualized results. At 840+ and normal text scale the controls sit beside results. Light uses V3 paper and forest. Dark uses deep green and pale sage. Use system type, 16-unit body text and minimum 48-unit control height. Larger font forces the vertical layout. Draft and search input use native keyboard behavior. Screen reader behavior remains in the [device matrix](DEVICE-COMPATIBILITY.md).
