# Seat Climate, plan 1: wersja testowa

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Kroki mają pola wyboru.

**Goal:** Aplikacja, która pokazuje poziomy grzania i wentylacji foteli i pozwala ustawić je ręcznie, żeby sprawdzić w aucie, czy zapis działa.

**Architecture:** `seats.js` zna sygnały auta: czyta stany i wysyła zapis z potwierdzeniem. `main.js` tylko rysuje i przekazuje dotyk. Automatyka to plan 2, dopiero gdy auto przyjmie zapis.

**Tech Stack:** Node 8 w aucie (bez nowszej składni), zestaw `idrive7-apps` (d7f8b92, MIT), SDK z `x_call` 4.25.3.

**Spec:** `docs/seat-climate/2026-12-23-seat-climate-design.md`

## Global Constraints

- Katalog aplikacji: `app-kit/apps/seat_climate/`, gałąź `seat-climate`. Nic nie jest wypychane na zewnątrz.
- Jedyne pole zapisu: `de.bmw.infotainment.climate.Climate.operationStratificationSeatHeating`. Nigdy `seatAutoClimate*` ani `operationAutomaticSwitchDriverSeat`.
- Zapis zmienia jeden poziom jednego fotela. Reszta: `KEINE_AKTION`, cztery pola rozkładu ciepła: 31 (wartość domyślna w katalogu auta).
- Najwyżej 3 próby co 2 s, wynik potwierdza odczyt poziomu z auta.
- Zapis tylko przy włączonym zapłonie (`VehicleCondition` >= 7) i nie podczas *Stop all*.
- Tylne fotele i tylna wentylacja: domyślnie wyłączone, wtedy nic do nich nie idzie.
- Bez kodu IterioDev.

## Review Focus

1. Poziom przychodzi jako liczba albo jako nazwa (`STUFE_2`): oba dają 2; 15 i nieznane dają "brak danych". (Zadanie 1)
2. Szybkie dotknięcie 3, potem 1: wygrywa ostatnie, stare próby nie wracają. (Zadanie 1)
3. Auto nie odpowiada na zapis, ale stan się zmienił: to sukces, nie błąd. (Zadanie 1)
4. Zapłon wyłączony w trakcie prób: dalsze próby ustają. (Zadanie 1)
5. Wyłączenie tylnych foteli, gdy otwarta jest ich karta: ekran wraca na kierowcę. (Zadanie 2)

## Zadanie 1: `seats.js`

**Files:** Create `apps/seat_climate/seats.js`; Test `kit/tools/test_seat_climate.js`

**Interfaces, Produces:**
- `SEATS`: klucze `driver`, `passenger`, `rearLeft`, `rearRight`
- `levelOf(raw) -> 0..3 | undefined`, `request(seat, kind, level) -> struct` (`kind`: `heat` | `cool`)
- `new Seats({ signals, log, now?, allowed? })`, `start()`, `stop()`, `onChange(fn)`
- `level(seat, kind)`, `occupancy(seat) -> 'person' | 'child' | 'empty' | 'none' | undefined`, `tempC()`, `state` (1..12)
- `set(seat, kind, level) -> Promise<{ ok, why }>`, `job(seat, kind) -> { level, status: 'sending' | 'ok' | 'failed', why } | null`

- [ ] Testy: budowa zapisu, odczyt, potwierdzenie, 3 próby, ostatni wygrywa, zapłon, *Stop all*
- [ ] `node kit/tools/test_seat_climate.js` nie przechodzi (brak modułu)
- [ ] Implementacja; ten sam test przechodzi
- [ ] Commit

## Zadanie 2: ekran

**Files:** Create `apps/seat_climate/app.json`, `apps/seat_climate/main.js`; Test: ten sam plik testu

- [ ] Testy: `tabs(settings)` i `pageFor(tabs, id)`: 2 karty domyślnie, 4 z tylnymi fotelami, powrót na kierowcę
- [ ] Karty foteli; na każdej grzanie i wentylacja: poziom z auta, `Off 1 2 3`, wynik ostatniego zapisu; na dole temperatura, zajętość, stan auta
- [ ] Commit

## Zadanie 3: zbudowanie i sprawdzenie na PC

- [ ] `python kit/tools/check_signals.py`: brak błędów dla `seat_climate`
- [ ] `python kit/tools/build.py seat_climate`: powstaje `.mgu`; manifest ma jeden setter i żadnego pola fabrycznej automatyki
- [ ] Zrzut ekranu z emulatora: karta kierowcy i karta tylna
- [ ] Testy zestawu używane przez tę aplikację nadal przechodzą
- [ ] Commit

## Zadanie 4: instrukcja testu w aucie

**Files:** Create `docs/seat-climate/test-w-aucie-1.md`

- [ ] Sprawdzić, jak MGU Store traktuje aplikację zainstalowaną poza nim
- [ ] Kopia, `verify`, instalacja, lista prób (4 fotele, grzanie i wentylacja, AUTO i bez), pobranie logu, wycofanie
- [ ] Instalacja dopiero po osobnej zgodzie użytkownika
