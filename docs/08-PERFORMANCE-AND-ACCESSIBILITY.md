# Performance and accessibility

Standard search is bounded to 30 returned products and typed inputs. The virtualized native list keeps its query while the keyboard is dismissed. Requests have a six-second client deadline and obsolete requests are aborted. In the November 27 localhost run, 60 HTTP searches over 1,000 synthetic products measured 8.19 ms p50 and 11.21 ms p95, including HTTP round trip and JSON decoding. The test verified the 30-result cap. Emulator input-to-render latency, cold startup, physical hardware and assisted search remain unmeasured.

Controls have 48-unit minimum intended touch height. Screen titles carry header semantics, input labels are available to the platform, and loading, count and errors use live regions. The split layout returns to a single column at increased font scale. The Android emulator kept the search action reachable at 150% font scale. The [device matrix](DEVICE-COMPATIBILITY.md) lists the separate physical and assistive-technology checks.
