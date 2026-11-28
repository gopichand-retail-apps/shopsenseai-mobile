# Portfolio walkthrough

Explain how a lookup moves from `SearchScreen` to the runtime-validated API, from a bearer session to a store grant, and from a prepared SQLite query to a typed product card. Show the test case that retrieves the same IDs after starting again from the durable file.

Review prompts:

- Why is an exact SKU matched against a canonical SKU, and how does unknown availability affect a result?
- How do you establish that a lost response created one product?
- Why do an organization-bound server credential and a native token represent different trust boundaries?
- How would a read projection import actual offers or inventory while keeping one authoritative writer?

[Architecture](03-ARCHITECTURE.md) · [Observed checks](06-TEST-AND-ACCEPTANCE.md)
