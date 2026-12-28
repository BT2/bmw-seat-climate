# Seat Climate for BMW iDrive 7

Seat heating, seat ventilation and steering wheel heating that switch on by themselves from the **outside temperature**, on a
BMW with iDrive 7 (MGU). Each seat has its own limit, level and time.

<a href="apps/bt2_seat_climate/README.md"><img src="docs/screens/bt2_seat_climate.png" alt="Seat Climate: the driver's page, heating and the steering wheel on by themselves at -3 °C" width="100%"></a>

**[What it does, what works, and what to look out for](apps/bt2_seat_climate/README.md)**: read it first, above all with a
child seat. Tried on one car so far. Use it at your own risk.

## Install

With the [MGU Store](https://github.com/robertnisipeanu/mgu-store) in the car: *Sources → Add source* → `BT2/bmw-seat-climate`,
*Branch* `main`, then *Store → Seat Climate → Install*. *Tags* works the same with released versions only. Don't choose
*Releases*: they have no package, because a built one contains BMW's SDK. The head unit builds the app itself.

This repository has only this one app. Other apps are in
[cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps), a source of its own.

## What is in here

| Folder | |
|---|---|
| `apps/bt2_seat_climate` | the app |
| `docs/seat-climate` | design notes, the test in the car, a preview for the PC (in Polish) |
| `kit`, `deploy`, `docs/*.md` | the app kit it is built with, taken from idrive7-apps: the Store needs `kit` to build the app. How to build and write apps is in [that project's README](https://github.com/cauliflowermossgrape/idrive7-apps#readme) |

BMW's SDK (`oap-sdk`), the car's signal catalog (`reference`) and built packages (`dist`) are not in the repository, on purpose.

## Licence and credits

MIT, see [LICENSE](LICENSE). The kit is by [cauliflowermossgrape](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT),
its Chinese translation by 小白151 ([NOTICE.zh-CN.md](NOTICE.zh-CN.md)). Except:

- `kit/renderd`, the GPU renderer, is [mgu-render](https://github.com/robertnisipeanu/mgu-store) by Robert Nisipeanu and
  IterioDev, GPL-3.0-or-later ([LICENSE](kit/renderd/LICENSE)); parts from the kit's first renderer stay MIT
  ([LICENSE.mgu-renderd](kit/renderd/LICENSE.mgu-renderd)), and so does `kit/renderd/inputgate`. It runs as a program of its own.
- `kit/emu/wasm` and `kit/emu/web/gfx`, the emulator's build of the same engine: GPL-3.0-or-later too.
- The fonts in `kit/runtime/fonts` and `kit/localization/fonts`: SIL Open Font License 1.1, their licences are beside them.

An unofficial hobby project, not affiliated with or endorsed by BMW AG.
