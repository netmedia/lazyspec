# Dizajn

## Ugovori
x

## Justification

### AGE-R-01 Agencije
- **Requested by:** vlasnik Ivo, na sastanku 3.12., "agencije trebaju svoje korisnike"
- **Functional not included:** none

### AGE-R-03 Upit i odluka vlasnika
- **Origin:**
  - D5 "vlasnik odobrava svaki upit"
  - S1 §4.2
- **Made up:** rok od 24 sata za odluku - bez roka upit visi zauvijek
- **Functional not included:** otkazivanje upita (AGE-R-05)

## Stories

### AGE-R-01 Agencije
- **Complexity vs. effort:** popis i obrazac · effort: small
- **Technical work:** `GET /api/agencies`, prazan popis, 360 px
- **Technical not included:** migracija (AGE-T-02)
- **Data:** `Agency`

### AGE-R-03 Upit i odluka vlasnika
- **Complexity vs. effort:** zauzetost u transakciji · effort: medium
- **Technical work:**
  - `POST /api/agency/bookings`
  - 409 kad je dan zauzet
- **Technical not included:** none
- **Routes:**
  - `POST /api/bookings/{id}/approve` — Vlasnik
