# Seat Climate 0.3.0: pierwszy test w aucie

Potrzebne: pendrive (FAT32 lub exFAT), laptop z kluczem SSH do pobrania logu, około 15 minut.
Auto stoi na zewnątrz, bieg P, silnik pracuje (ekran aplikacji ma pokazać `Ready to drive`).

## 1. Pendrive (na laptopie)

PowerShell, zamiast `E:` wpisz literę swojego pendrive'a:

```powershell
New-Item -ItemType Directory -Force E:\oap
Copy-Item "C:\Repos\bmw-seat-climate\dist\seat_climate@0.3.0.tgz" E:\oap\
```

Nie udostępniaj tego pliku nikomu: zawiera SDK BMW.

## 2. Instalacja przez MGU Store

1. Włóż pendrive. W MGU Store otwórz **Sources**: pendrive powinien pojawić się sam.
2. **Store → Seat Climate → Install**. Jeśli aplikacji nie widać, ustaw filtr na **All sources**.
3. Ikona pojawi się w aplikacjach. Po instalacji cała automatyka jest wyłączona.

Jeśli Store odmówi instalacji, zrób zdjęcie komunikatu i na tym skończ.

## 3. Test ręczny

Zapisz, co się stało. Najważniejsze: czy **lampki na przyciskach foteli** zmieniają się razem z aplikacją.

| Nr | Co zrobić | Czego się spodziewać |
|---|---|---|
| 1 | Driver, Heating: 1, 2, 3, Off (co ok. 5 s) | lampki 1, 2, 3, 0; w aplikacji `confirmed by the car` |
| 2 | Driver, Ventilation: 1, 2, 3, Off | tak samo |
| 3 | Włącz wentylację kierowcy przyciskiem w aucie | aplikacja pokazuje ten sam poziom |
| 4 | Powtórz 1 i 2 z klimatyzacją w AUTO | tak samo |
| 5 | Passenger: pusty fotel, potem ktoś siada | na dole `Empty`, potem `Occupied` |
| 6 | Settings: Rear seats = On; Rear left i Rear right, Heating: 2, Off | grzeje właściwy fotel, lewy to lewy |
| 7 | Settings: Rear ventilation = On; obejrzyj Rear left, potem ustaw z powrotem Off | `--` oznacza, że auto zgłasza brak wentylacji |
| 8 | Porównaj CABIN na dole ekranu z odczuwalną temperaturą w kabinie | wartość 6-31 °C, rośnie przy grzaniu; `--` oznacza brak odczytu |

`not set: the car did not confirm it` przy punkcie 1: auto nie przyjmuje zapisu. Pomiń część 4 i pobierz log.

## 4. Test automatyki (fotel kierowcy)

1. Heating: BELOW ustaw powyżej temperatury z pola OUTSIDE, LEVEL 2, TIME 1 min, włącz AUTO.
   Grzanie ma włączyć się od razu i zgasnąć po minucie (`done for this drive`).
2. Wyłącz i włącz AUTO: grzanie rusza ponownie. Zmień poziom przyciskiem w aucie: po kilku sekundach aplikacja ma
   pokazać `set by hand, paused for this drive` i już nic nie zmieniać.
3. LATE ENTRY (tylko pasażer i tył) sprawdzisz przy okazji zwykłej jazdy: ktoś wsiada po ponad 5 minutach.
   Off: nic się nie włącza, `got in later, Late entry is off`. On: włącza się od razu.
4. Na koniec ustaw swoje wartości albo wyłącz AUTO.

## 5. Log

Laptop w hotspocie auta. Adres IP pokaże `python ssh_enable.py status` w folderze narzędzia SSH.

```powershell
$Key = "<folder z kluczem>\id_rsa"
$Car = "root@<adres IP>"
scp -i $Key "${Car}:/var/opt/public/oap/oap_*/data/seat_climate.log" "$HOME\bmw-seat-climate\"
```

## Cofnięcie

- **Usunięcie:** MGU Store → Installed → Seat Climate → Remove. Usuwa też dane aplikacji.
- **Grzanie nie gaśnie:** wyłącz je przyciskiem w aucie. Automatyka tej funkcji milknie wtedy do końca jazdy.
- **Zatrzymanie wszystkiego:** Settings → Stop all. Aplikacja nic więcej nie wysyła do auta.

## Później: aktualizacje bez pendrive'a

MGU Store umie sam budować aplikację z prywatnego repo `BT2/bmw-seat-climate` (gałąź `main`). Wymaga to internetu w aucie
oraz logowania do GitHuba w Settings → Accounts. Repo jest przygotowane tak, że Store pokaże z niego tylko Seat Climate.
