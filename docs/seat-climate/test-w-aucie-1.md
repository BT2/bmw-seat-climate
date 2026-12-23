# Seat Climate 0.4.0: pierwszy test w aucie

Potrzebne: internet w aucie (albo pendrive), telefon do logowania w GitHubie, laptop z kluczem SSH do pobrania logu, około 15 minut.
Auto stoi na zewnątrz, bieg P, silnik pracuje (ekran aplikacji ma pokazać `Ready to drive`).

## 1. Instalacja przez MGU Store z prywatnego repo (zalecane)

Auto musi mieć internet (Wi-Fi z telefonu lub inne połączenie widoczne w Store).

1. MGU Store → **Settings → Accounts → Sign in with GitHub**. Zeskanuj kod QR, wpisz kod na telefonie i zaloguj się na
   konto `BT2`.
2. Zainstaluj na koncie aplikację GitHub **mgu-store** (Store pokaże kod QR). Wybierz **Only select repositories**
   i tylko `bmw-seat-climate`. Aplikacja może jedynie czytać zawartość tego repo.
3. **Sources → Add source**, wpisz `BT2/bmw-seat-climate`, wybierz **Branch**, potem `main`.
4. **Store → Seat Climate → Install**. Auto samo zbuduje aplikację na swoim SDK (limit 10 minut).
   Instalacja restartuje wszystkie działające aplikacje, więc zrób to na postoju.
5. Po instalacji cała automatyka jest wyłączona.

Zamiast logowania można użyć tokenu GitHub (fine-grained, tylko to repo, **Contents: Read-only**) przez **Add token**.
Kolejną wersję Store pokaże jako aktualizację. Sam jej nie zainstaluje.

Jeśli Store odmówi instalacji, zrób zdjęcie komunikatu i spróbuj z pendrive'a.

## 2. Zapasowo: pendrive, bez internetu i logowania

PowerShell na laptopie, zamiast `E:` wpisz literę swojego pendrive'a (FAT32 lub exFAT):

```powershell
New-Item -ItemType Directory -Force E:\oap
Copy-Item "C:\Repos\bmw-seat-climate\dist\bt2_seat_climate@0.4.0.tgz" E:\oap\
```

Włóż pendrive do auta. **Sources** powinno pokazać go samo, potem **Store → Seat Climate → Install**. Jeśli aplikacji nie
widać, ustaw filtr na **All sources**. Nie udostępniaj tego pliku nikomu: zawiera SDK BMW.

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
| 9 | Driver, STEERING WHEEL: On, po chwili Off; potem przycisk na kierownicy | kierownica robi się ciepła, stan w aplikacji zgadza się z autem; `confirmed by the car` |

`not set: the car did not confirm it` przy punkcie 1: auto nie przyjmuje zapisu. Pomiń część 4 i pobierz log.

## 4. Test automatyki (fotel kierowcy)

1. Heating: BELOW ustaw powyżej temperatury z pola OUTSIDE, LEVEL 2, TIME 1 min, włącz AUTO.
   Grzanie ma włączyć się od razu i zgasnąć po minucie (`done for this drive`).
2. Wyłącz i włącz AUTO: grzanie rusza ponownie. Zmień poziom przyciskiem w aucie: po kilku sekundach aplikacja ma
   pokazać `set by hand, paused for this drive` i już nic nie zmieniać.
3. LATE ENTRY (tylko pasażer i tył) sprawdzisz przy okazji zwykłej jazdy: ktoś wsiada po ponad 5 minutach.
   Off: nic się nie włącza, `got in later, Late entry is off`. On: włącza się od razu.
4. STEERING WHEEL: BELOW powyżej OUTSIDE, TIME 1 min, włącz AUTO: grzanie kierownicy włącza się i gaśnie po minucie.
5. Ustaw swoje wartości, wyłącz auto na co najmniej 20 minut i wróć: wszystkie wartości mają być takie same.
6. Settings → Autostart = Off, wyłącz auto na co najmniej 20 minut i wróć: nic nie włącza się samo, dopóki nie otworzysz
   aplikacji. Ustaw z powrotem On.
7. Settings → Reset all (dwa naciśnięcia) przywraca domyślne. Na koniec ustaw swoje wartości albo wyłącz AUTO.

## 5. Log

Laptop w hotspocie auta. Adres IP pokaże `python ssh_enable.py status` w folderze narzędzia SSH.

```powershell
$Key = "<folder z kluczem>\id_rsa"
$Car = "root@<adres IP>"
scp -i $Key "${Car}:/var/opt/public/oap/oap_*/data/bt2_seat_climate.log" "$HOME\bmw-seat-climate\"
```

## Cofnięcie

- **Usunięcie:** MGU Store → Installed → Seat Climate → Remove. Usuwa też dane aplikacji.
- **Grzanie nie gaśnie:** wyłącz je przyciskiem w aucie. Automatyka tej funkcji milknie wtedy do końca jazdy.
- **Zatrzymanie wszystkiego:** Settings → Stop all. Aplikacja nic więcej nie wysyła do auta.
