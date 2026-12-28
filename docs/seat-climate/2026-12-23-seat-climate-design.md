# Seat Climate: projekt

Data: 2026-12-23. Status: zaakceptowany.

## Cel

Własna, darmowa aplikacja na BMW iDrive 7, która sama włącza grzanie i wentylację foteli zależnie od
temperatury zewnętrznej. Użytkownik wybiera próg, poziom i czas. Fabryczna funkcja tego typu jest płatna.

## Zakres

W zakresie:
- fotel kierowcy i pasażera: grzanie i wentylacja, automatyka i sterowanie ręczne z ekranu,
- opcjonalnie fotele tylne, lewy i prawy: to samo, włączane przełącznikiem w ustawieniach aplikacji.

Poza zakresem:
- fabryczna automatyka BMW (`seatAutoClimate*`, `operationAutomaticSwitchDriverSeat`): aplikacja jej nie włącza ani nie zapisuje,
- odblokowywanie funkcji, których auto nie ma,
- trzeci rząd foteli i kierownica,
- kod i narzędzia IterioDev (licencja PolyForm Strict).

## Ustawienia

Osobno dla każdego fotela oraz osobno dla grzania i wentylacji:

| Ustawienie | Zakres | Grzanie | Wentylacja |
|---|---|---|---|
| Automatyka | wł. / wył. | wył. | wył. |
| Próg temperatury | co 1°C | poniżej 0°C | powyżej 18°C |
| Poziom | 1-3 | 2 | 2 |
| Czas | 0-60 min, 0 = bez limitu | 10 min | 10 min |

Dodatkowo w Settings: **Rear seats** (domyślnie wył.) oraz **Rear ventilation** (domyślnie wył., bo tylna wentylacja jest
jeszcze rzadsza). Wyłączone: tylnych foteli nie ma na ekranie i aplikacja nic do nich nie wysyła. To przełącznik,
a nie automatyczne wykrywanie, bo poziom 0 może znaczyć zarówno "wyłączone", jak i "auto tego nie ma".

Po instalacji wszystko jest wyłączone, więc aplikacja nic nie robi, dopóki użytkownik tego nie włączy.

## Działanie

1. Automatyka działa tylko, gdy auto jest gotowe do jazdy (`FAHREN`).
2. Gdy temperatura spełnia próg, aplikacja od razu ustawia wybrany poziom (30 s czekania usunięte na prośbę użytkownika, 0.2.1). Może to nastąpić także w trakcie jazdy.
3. Czas > 0: po jego upływie funkcja się wyłącza i nie wraca do końca jazdy.
4. Czas = 0: funkcja wyłącza się dopiero 2°C za progiem (grzanie od +2°C, wentylacja od 16°C przy domyślnych progach).
   Może włączyć się ponownie, gdy temperatura znów spełni próg.
5. Ręczna zmiana poziomu przyciskiem wygrywa: automatyka tej funkcji na tym fotelu milknie do końca jazdy.
6. Jeśli grzanie lub wentylacja fotela już działa, automatyka nie włącza drugiej funkcji ani nie zmienia poziomu.
7. Pasażer: tylko gdy czujnik zgłasza osobę (`SITZ_BELEGT`). Pusty fotel lub fotelik dziecięcy: nic nie włącza, a to,
   co sama włączyła, wyłącza.
8. Fotele tylne: automatyka tylko przy `SITZ_BELEGT`. Z tyłu auto **nie odróżnia fotelika dziecięcego od osoby**, więc
   aplikacja ostrzega o tym przy włączaniu automatyki. Gdy auto nie ma tylnych czujników, zostaje sterowanie ręczne.
9. Brak ważnej temperatury (wartość 255): nic nowego nie włącza.
10. Restart aplikacji w trakcie jazdy nie zaczyna odliczania od nowa (stan zapisany w pliku).

## Ekran

```
SEAT CLIMATE     Driver | Passenger | Rear left* | Rear right* | Settings     outside 3.5 C

  HEATING                          VENTILATION
  now: 2     off in 7 min          now: off
  [Off] [1] [2] [3]                [Off] [1] [2] [3]

  Auto      on                     Auto      off
  Below     0 C                    Above     18 C
  Level     2                      Level     2
  Time      10 min                 Time      10 min
```

`*` tylko po włączeniu *Rear seats* w Settings.

Pierwsza wersja jest po angielsku: zestaw nie ma polskiego tłumaczenia.

## Sygnały (katalog z auta, 2026-12-23)

| Do czego | Sygnał | Stan |
|---|---|---|
| Poziom grzania | `Climate.statusSeatHeatingDR` / `PS` | potwierdzony w aucie, z AUTO i bez |
| Poziom grzania, tył | `Climate.statusSeatHeatingDRR` (lewy) / `PSR` (prawy) | potwierdzony w aucie: 3 -> 0 |
| Poziom wentylacji, tył | `Climate.statusSeatClimateDRR` / `PSR` | w katalogu, niesprawdzony |
| Poziom wentylacji | `Climate.statusSeatClimateDR` / `PS` | w katalogu, niesprawdzony |
| Temperatura | `EnvironmentalInformation.ExteriorTemperature` (x 0,5 - 40) | odczytana: 3,5 C |
| Stan auta | `VehicleCondition` | odczytany: `FAHREN` |
| Zajętość fotela | `CDS2.statusSeatOccupancy` (`DR`, `PS`, `RLH`, `RRH`) | w katalogu, niesprawdzony |
| Zapis poziomu | `Climate.operationStratificationSeatHeating` | w katalogu dla czterech foteli, niesprawdzony |

Lewy tylny = `DRR` (za kierowcą) dotyczy aut z kierownicą po lewej.

Każdy zapis zmienia tylko poziom jednego fotela, a pozostałe pola mają wartość "bez akcji". Dla czterech pól rozkładu
ciepła katalog nie podaje takiej wartości; ustalimy ją przed pierwszym zapisem. Po zapisie aplikacja sprawdza stan
fotela. Najwyżej 3 próby, potem komunikat na ekranie i koniec prób.

## Podejścia

- **A. Rozbudowa Seats i Comfort od IterioDev:** najwięcej gotowego, ale wymaga zgody autora. Odrzucone.
- **B1. Własna usługa z rootem:** pełna kontrola, ale najwięcej pracy i ryzyka w aucie. Odrzucone.
- **B2. Aplikacja na zestawie `idrive7-apps` (MIT):** ma pracę w tle, ekran, odczyt i zapis sygnałów. **Wybrane.**

## Etapy

1. **PC:** Node.js, SDK z pliku `x_call`, zbudowanie pustej aplikacji.
2. **Wersja testowa:** odczyt i ręczne ustawianie poziomów, bez automatyki.
3. **Test w aucie, na postoju:** zapis grzania i wentylacji dla obu foteli, z AUTO i bez; zajętość fotela pasażera.
   Fotele tylne: ten sam test grzania (auto je ma); wentylacja tylko, jeśli auto ją ma.
   **Jeśli auto nie przyjmie zapisu, zatrzymujemy się i wracamy do projektu.**
4. **Automatyka:** logika w osobnym module, testy na PC z symulowanym czasem i temperaturą, ekran w emulatorze.
5. **Test w aucie:** próg, czas, ręczna zmiana, pasażer, tył.

## Ryzyka

- Auto może odrzucić zapis z aplikacji albo wymagać innego pola przy włączonym AUTO (kandydat: `operationAURAPerso`,
  tylko pola poziomu; obejmuje wyłącznie fotele przednie).
- Instalacja nie może naruszyć MGU Store ani jego aplikacji. Sposób instalacji sprawdzamy przed etapem 3.
- Zbudowany pakiet zawiera SDK BMW: tylko do własnego auta, bez publikowania.

## Uzupełnienie: tylko to, co jest zamontowane (2026-12-23)

Ręczne poziomy grzania i wentylacji nie są w BMW płatne; płatna jest tylko fabryczna automatyka, a tej aplikacja nie używa.
Aplikacja steruje grzaniem i wentylacją wyłącznie tych foteli, które mają je zamontowane. Auto podaje dla każdego fotela
i trybu poziom 0–3 albo 15 (`SIGNAL_UNGUELTIG`, brak ważnego sygnału). Założenie do sprawdzenia w aucie: 15 na stałe oznacza
brak funkcji. Do tego czasu wersja testowa niczego nie ukrywa, bo odczyt wentylacji nie został jeszcze potwierdzony.

## Uzupełnienie: automatyka w wersji 0.2.0 (2026-12-23)

Na prośbę użytkownika automatyka powstała przed testem w aucie (etap 4 przed etapem 3). Po instalacji jest wyłączona.
Moduł `apps/bt2_seat_climate/auto.js`, testy `kit/tools/test_seat_climate_auto.js`. Aplikacja startuje sama z iDrive i działa w tle.

Doprecyzowane przy pisaniu:
- jazda kończy się po 10 s bez gotowości do jazdy; restart aplikacji w ciągu 10 min to wciąż ta sama jazda,
- inny poziom utrzymany ponad 6,5 s oznacza ręczną zmianę (pojedynczy spóźniony odczyt nie),
- wyłączenie i włączenie Auto kasuje pauzę po ręcznej zmianie; wyłączenie Auto gasi to, co automatyka włączyła,
- pusty fotel przez 30 s: wyłączenie; po powrocie osoby biegnie pozostały czas,
- po postoju do 20 min auto może samo przywrócić poprzedni poziom: automatyka przejmuje go i odlicza czas od nowa,
- progi grzania i wentylacji fotela dzieli co najmniej 4°C,
- "Stop all": aplikacja nic nie wysyła, więc to, co już grzeje, wyłącza się przyciskiem w aucie.

## Uzupełnienie: późniejsze wsiadanie, krótki postój, kabina (0.3.0, 2026-12-23)

Uzgodnione z użytkownikiem:
- **LATE ENTRY** dla pasażera i tylnych foteli, osobno dla grzania i wentylacji. Kto wsiądzie w pierwszych 5 minutach
  jazdy, jest traktowany jak na starcie. Później: Off = nic samo się nie włącza, On = włącza się jak na starcie.
  Domyślnie grzanie Off, wentylacja On. Liczy się chwila wsiadania, nie chwila przekroczenia progu.
- **Postój do 15 minut** to ta sama jazda: co się skończyło, nie rusza od nowa, a co postój przerwał, dostaje resztę czasu.
  Zastępuje wcześniejsze "jazda kończy się po 10 s" i "restart w ciągu 10 min".

Dodane po sprawdzeniu, że temperatura w kabinie jest dostępna:
- `Climate2.statusTemperatureInside`: surowa wartość x 0,1 + 6 °C (6-31 °C, od 251 brak wartości). Sygnał i przelicznik
  ustalone na podstawie projektu cockpit-plus-pl (GPL-3.0; bez kopiowania kodu). W nagraniach z auta użytkownika `Climate2`
  odpowiada, ale samego pola z temperaturą w nich nie ma: do sprawdzenia w aucie.
- trzeci wybór LATE ENTRY dla grzania, "Cabin < 15 °C": grzeje spóźnioną osobę tylko, gdy w kabinie jest poniżej 15 °C.

Identyfikator aplikacji od 2026-12-23: `bt2_seat_climate` (Store zaleca własny przedrostek; przed pierwszą instalacją).

## Uzupełnienie: zapamiętywanie i "Reset all" (0.4.0, 2026-12-23)

- Każda zmiana (Auto, próg, poziom, czas, LATE ENTRY, tylne fotele) zapisuje się od razu i zostaje po wyłączeniu auta.
  Poziom ustawiony ręcznie (Off/1/2/3) nie jest ustawieniem: o nim po postoju decyduje auto.
- **Settings > Reset all**, dwa naciśnięcia w ciągu 5 s: wszystkie ustawienia aplikacji wracają do domyślnych, także motyw
  i tylne fotele. Auto jest wtedy wyłączone, więc gaśnie to, co automatyka włączyła. Poprzednie wartości są w Settings history.

## Uzupełnienie: ogrzewanie kierownicy (0.4.0, 2026-12-23)

Na prośbę użytkownika, na stronie kierowcy: włącz/wyłącz ręcznie oraz automatyka z własnym progiem (domyślnie poniżej 0 °C)
i czasem (domyślnie 10 min, 0 = bez limitu). Po instalacji wyłączona.
- Kierownica zna tylko włączone i wyłączone, nie ma poziomów. Działa niezależnie od grzania i wentylacji fotela.
- Reguły jazdy, postoju do 15 minut i ręcznej zmiany są te same co dla foteli.
- Odczyt: `SteeringWheelClimate.heatingState` (`functionalityCoded`, `availability`, `heating`). Nagranie z auta użytkownika
  pokazuje dwa pierwsze jako true oraz zmianę `heating` z false na true.
- Zapis: metoda `requestHeating(requestor[5], heating)`. Znaczenie pięciu bajtów `requestor` nie jest znane; wysyłane są zera,
  bo z nimi działało to na G82 (notatka IterioDev, użyty tylko fakt). W aucie użytkownika zapis jest do sprawdzenia.
- Auto bez tej funkcji (`functionalityCoded` = false): pasek kierownicy znika.

## Uzupełnienie: ustawienie Autostart (0.4.0, 2026-12-23)

- **Settings > Autostart**, domyślnie On: automatyka działa od startu iDrive, bez otwierania aplikacji.
- Off: iDrive nadal uruchamia aplikację (to ustala się przy instalacji), ale ona nic nie czyta z auta i nic nie wysyła,
  dopóki użytkownik jej nie otworzy. Od otwarcia automatyka działa, także po wyjściu z aplikacji, aż iDrive ją zamknie.
- Przełączenie na Off nie przerywa trwającej jazdy, działa od następnego startu aplikacji.

## Uzupełnienie: po pierwszym teście w aucie (0.4.1, 2026-12-23)

Użytkownik: instalacja przez Store działa. Dwa błędy:
- **SEAT pokazywało `--`.** `CDS2.statusSeatOccupancy` w tym aucie milczy albo nie jest wypełniony. Teraz czytane są też
  `dass.BeltContactSeatOccupancy` (moduł poduszek) i `occupantmodel.SeatInformation`; wygrywa pierwsze, które zna fotel.
  Gdy żadne nie zna, decyduje pas (`Belt fastened` / `Belt open`). Pas nie odróżnia fotelika od osoby, więc jest ostrzeżenie
  i włączenie Auto wymaga potwierdzenia. Które źródło działa w aucie, pokaże log (`services:`, `occupancy`, `seats:`).
- **Zmiana progu nie działała przy włączonym Auto.** Po ręcznej zmianie albo po upływie czasu funkcja jest wstrzymana do końca
  jazdy i dotąd zdejmowało to tylko wyłączenie i włączenie Auto. Teraz zdejmuje to też przesunięcie progu tak, że obejmuje
  więcej temperatur (grzanie wyżej, wentylacja niżej). Dłuższy czas po `done` daje pozostałą resztę. Odwrotne zmiany pauzy
  nie ruszają, żeby nie włączyć czegoś, co ktoś właśnie wyłączył.

## Uzupełnienie: po zewnętrznym audycie (0.4.2, 2026-12-23)

Audyt wersji 0.4.1 opisał 19 ustaleń. Skrypty audytora odtworzyły się na 0.4.1. Zmiany:
- **Fotelik** z dowolnego czujnika ma pierwszeństwo: nic nie startuje, a to, co włączyła automatyka, gaśnie od razu. Odwołać go
  może tylko czujnik (nie pas), po 30 s. Rzecz na fotelu to nie osoba.
- **Nieważny pas lub czujnik** nie jest pamiętany. Gdy nic już nie wiadomo (kto siedzi, a bez limitu czasu także temperatura),
  po 2 min wyłączenie. Usługa, która zniknęła, się nie liczy. Z dwóch źródeł pasa wystarczy jedno "odpięty", żeby nie startować.
- **Polecenia**: warunki są sprawdzane jeszcze raz, gdy przychodzi kolej w kolejce. Po Stop all, wyłączeniu Auto, zmianie stanu auta
  albo wykryciu fotelika nic nie wychodzi. Potwierdzeniem jest tylko odczyt po wysłaniu.
- **Brak potwierdzenia**: spóźnione włączenie jest odliczane jak każde. Niepotwierdzone wyłączenie (także ręczne Off w aplikacji) zostaje
  na ekranie, aż fotel zgaśnie, i jest ponawiane 5 razy co minutę.
- **Ręka** po krótkim postoju: wyłączenie zaraz po ruszeniu nie jest już cofane. Dotknięcie poziomu, który ustawiła automatyka, nie
  zdejmuje czasu.
- **Czas** biegnie też podczas zawieszenia, restartu aplikacji, Stop all i przy włączonym zapłonie bez gotowości do jazdy.
- **Grzanie i wentylacja** fotela: wybór jednej na ekranie najpierw wyłącza drugą. Druga włączona przyciskiem w aucie wyłącza automatykę
  pierwszej.
- Potwierdzenie Auto jest osobne dla każdego fotela i potrzebne też, gdy nic nie wiadomo o fotelu (`--`).
- TIME: "No limit" jest teraz za 60 min, więc minus nie włącza go przypadkiem. Znaczenie bez zmian.
- **Settings > Automation**: wyłącznik całej automatyki, widoczny też w ustawieniach iDrive. Bez dotyku zestawu (układ Standard) strona mówi,
  gdzie włączyć przyciski.
- Aplikacja nie czyta już `statusAURAPerso` (były tam pola AUTO z BMW; trafiały tylko do logu).
- Testy Seat Climate działają w CI, także na Node 8.16.2 jak w aucie.

Bez zmian, bo tak uzgodniono z użytkownikiem: czas "bez limitu", start na sam pas (z ostrzeżeniem i potwierdzeniem), wznowienie
przez przesunięcie progu, przejęcie poziomu przywróconego przez auto, sterowanie kierownicą.
Do sprawdzenia w aucie: czy 31 w rozkładzie ciepła niczego nie zmienia i czy kierownica przyjmuje zera w `requestor`.

## Uzupełnienie: kierownica i czujniki po teście 0.4.2 (0.4.3, 2026-12-23)

- **Kierownica nie reagowała na aplikację**, choć odczyt działał. Log: `set driver.wheel: requestor: Not an array`. Pięć bajtów szło jako
  Buffer, a iDrive przyjmuje w tym miejscu tylko zwykłą listę, więc polecenie w ogóle nie wychodziło. Teraz idzie lista zer. Czy auto
  przyjmie zera, pokaże dopiero następny test.
- **Kto siedzi w tym aucie:** działa `BeltContactSeatOccupancy` (moduł poduszek). Czujnik ma tylko fotel pasażera, a kierowca i tył
  zgłaszają "brak systemu", więc tam decyduje pas. `SeatInformation` w tym aucie nie ma.

## Uzupełnienie: ciepła kabina w trakcie jazdy (0.4.4, 2026-12-28)

Kierownica z 0.4.3 działa w aucie, więc auto przyjmuje zera w `requestor`.

Z jazdy użytkownika: po 15 min, w kabinie ponad 15 °C, na zewnątrz spadło z 3,5 do 2,5 °C przy progu 3 °C i ruszyło grzanie fotela
kierowcy. Powód: Auto czekało na próg przez całą jazdę, a kabina liczyła się tylko dla spóźnionego pasażera i tyłu.
- Teraz **grzanie (wszystkie fotele i kierownica) po pierwszych 5 minutach rusza tylko, gdy w kabinie jest poniżej 15 °C**. Gdy temperatury
  w kabinie nie widać, nie rusza.
- 5 minut liczy się od nowa po włączeniu Auto, przesunięciu progu, włączeniu Automation i dla kogoś, kto dopiero wsiadł.
- To, co przerwał krótki postój, dostaje resztę czasu jak dotąd. To, co już grzeje, nie gaśnie od ciepłej kabiny.
- "No limit": po wyłączeniu przez temperaturę wraca tylko w zimnej kabinie.
- Wentylacja bez zmian.
