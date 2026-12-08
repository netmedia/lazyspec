- Release order:

  | Step | Module | Depends on |
  | --- | --- | --- |
  | 1 | Setup | — |
  | 2 | Reservations | 1 |

| Phase | Track | Owner | Files | Check |
| --- | --- | --- | --- | --- |
| 1 | B – Web | API team | `spec/changes/{reservation-payment,register-guest,customer-profile,unusuallylongunbrokenbranchidentifierforregression}/**` | `validate --all --strict` |
| 1 | C – PM | Delivery | `docs/decisions.md`, release notes | Review |
