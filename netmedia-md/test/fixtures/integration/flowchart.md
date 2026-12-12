# Purchase approval

```mermaid
flowchart TD
    start(["Purchase needed"]) --> amt{"Amount over €5,000?"}
    amt -->|No| mgr["Line manager approves"]
    amt -->|Yes| cfo[["CFO approval"]]
    mgr --> po@{ shape: doc, label: "Purchase order" }
    cfo --> po
    %% kept as written
    classDef urgent stroke-width:2px
```

Owner: Finance.
