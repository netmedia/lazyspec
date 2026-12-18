## Purpose
Agencije rezerviraju brodove vlasnika.

## ADDED Requirements

### Requirement: AGE-R-01 Agencije
**Story**: Vlasnik vodi agencije. Svaka ima korisnike.

**Priority**: P1 · **Sources**: S1 §2

Sustav MORA (MUST) ispuniti kriterije prihvaćanja ovog zahtjeva.

#### Scenario: AGE-S-01 Dva korisnika
- **WHEN** vlasnik doda agenciju
- **THEN** agencija je na popisu

### Requirement: AGE-R-03 Upit i odluka vlasnika
**Story**: Agencija šalje upit. Vlasnik odluči.

**Priority**: P2 · **Sources**: D5

Sustav MORA (MUST) ispuniti kriterije prihvaćanja ovog zahtjeva.

#### Scenario: AGE-S-20 Upit za slobodan dan
- **WHEN** korisnik agencije pošalje upit
- **THEN** upit čeka vlasnika
