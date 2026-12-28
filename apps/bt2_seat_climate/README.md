# Seat Climate

Switches seat heating, seat ventilation and steering wheel heating by itself, from the **outside temperature**, on a BMW with
iDrive 7 (MGU). Each seat has its own limit, level and time. The levels can also be set by hand on the same screen.

![Driver's page: heating and the steering wheel on by themselves at -3 °C](../../docs/screens/bt2_seat_climate.png)

> **Tried on one car so far**, and not everything on it: see [Status](#status). Use it at your own risk.
> **Seat heating can burn** a person who does not feel the heat well or cannot switch it off, such as a small child. Leave
> *Auto* off for a seat with a child seat, an animal or such a person.

## Install

With the [MGU Store](https://github.com/robertnisipeanu/mgu-store) in the car and internet access:

1. **Sources → Add source**, enter `BT2/bmw-seat-climate`, choose **Branch**, then `main` (not *Releases*: they have no package).
2. **Store → Seat Climate → Install**. The head unit builds the app itself, which can take some minutes.

Everything is off after installing. **Remove** in the Store takes the app and its settings away again.

## What it does

| On the screen | Meaning |
|---|---|
| **Off / 1 / 2 / 3** | The level now; press one to set it by hand. The steering wheel only has Off / On |
| **AUTO** | The automation for this function of this seat |
| **BELOW / ABOVE** | The outside temperature: heating starts below it (0 °C by default), ventilation above it (18 °C) |
| **LEVEL** | The level the automation sets (2 by default) |
| **TIME** | Off again after this long (10 min by default). *No limit*, past 60 min: off once the temperature is 2 °C past the limit for half a minute, so on a cold day it heats all the way; once off, it comes back only in a cold cabin |
| **LATE ENTRY** | Not for the driver. Whether it still starts for someone who gets in more than 5 minutes into the drive: by default heating does not, ventilation does. Heating can also depend on the cabin being below 15 °C |

How it behaves:

- It starts as soon as the car is ready to drive and the temperature is past the limit, with the app closed too.
- **Heating is for a cold start.** When the temperature only falls below the limit later than 5 minutes into the drive,
  heating (any seat, and the steering wheel) starts only while the cabin is below 15 °C. The 5 minutes count anew when you
  switch *Auto* on or move the limit, and for someone who gets in later. Ventilation does not ask for the cabin.
- The app never has heating and ventilation of a seat on together: choosing one on the screen first switches the other off.
  Their limits stay at least 4 °C apart.
- **Your hand wins.** A level changed on the seat's button or on the screen pauses *Auto* for that function until the end of
  the drive. *Auto* off and on, or a limit moved to cover more temperatures, takes it up again. The app sees only the level,
  not who set it: a level the car itself brings back after a short stop counts as the one *Auto* had on.
- A stop shorter than 15 minutes is the same drive: what was cut short gets the rest of its time. While the seat stays on, its
  time runs, also with the engine off, during *Stop all* and while the app restarts.
- **Seats other than the driver's** need someone in them. The app asks the car's seat sensors; where they say nothing, a
  fastened **seat belt** counts. Empty, or the belt open, for 30 seconds: off; nothing known any more for
  2 minutes: off. A **child seat** reported by any sensor stops it at once. A belt cannot tell a child seat from a person,
  so the screen warns about it and *Auto* has to be confirmed.
- A request counts only once the car reports the new level. After three tries without that it says so and stops trying. When it
  is a **switching off** that is not confirmed, the screen says so until the seat is off, and it is asked for again five times,
  a minute apart. Check the button in the car then.

**Settings:** *Autostart* (on by default; off: the app leaves the seats alone until it is opened),
*Automation* (off: every *Auto* stops, and what it had on goes off), *Rear seats*, *Rear ventilation*,
theme, layout, *Reset all* (press twice), and the kit's *Stop all*, *Settings history* and *QR log*. *Stop all* stops the app
from sending anything, it goes on reading; switch off with the car's button what is already on. The buttons on the page need the
layout *Full screen* and the GPU renderer; without them the page only shows, and *Automation* is the way to stop it. Every choice is kept when the car is off.

![Passenger's page: ventilation on by itself at 26 °C](../../docs/screens/bt2_seat_climate_passenger.png)

## BMW's own seat automation

The app only uses the manual levels, those behind the seat buttons. It neither reads nor changes BMW's own automatic seat
climate, and does not unlock it. (Up to 0.4.1 it wrote a status that also has the AUTO fields to its log, without using it.)

## Status

As of version 1.0.0:

| | |
|---|---|
| Works in the car | installing from the MGU Store, the outside temperature, the seats' levels, the steering wheel's heating, who sits in the passenger's seat (from the airbag unit; the rear seats only by their belts) |
| Not confirmed in the car yet | the cabin temperature, and with it no heating later in a drive with a warm cabin (new in 0.4.4), how it goes on after a short stop, that a request leaves the heat distribution as it was |
| Left-hand drive only | the rear seats are the car's "behind the driver" and "behind the passenger"; in a right-hand drive car left and right may be swapped |
| Tested without a car | the rules above, on a simulated car, also in the repository's checks: `node kit/tools/test_seat_climate.js` and `node kit/tools/test_seat_climate_auto.js` |

A report from another car helps: **Settings → QR log**, the lines with `services:`, `occupancy`, `seats:` and `set`. Look
through the log before you publish it.

## How it is built

| File | |
|---|---|
| `app.json` | manifest: signals and what may be written, settings |
| `engine.js` | the background work, *Autostart*, *Stop all* |
| `seats.js` | reads and sets the levels, reads the temperatures and the car's state |
| `occupancy.js` | who sits where: three services, then the seat belts |
| `auto.js` | the automation, and its state over a restart |
| `main.js`, `pages.js`, `icons.js`, `reset.js` | the screen, *Reset all* |

It writes two things: one level field of `Climate.operationStratificationSeatHeating`, with every other field at "no action"
(the heat distribution at the catalog's default, 31; that it means "no action" is an assumption), and `SteeringWheelClimate.requestHeating`. The meaning of that method's five
`requestor` bytes is not known; zeros are sent, and the car takes them.

**Try it on a PC** (Windows, with the SDK as in [the kit's README](https://github.com/cauliflowermossgrape/idrive7-apps#31-get-the-sdk-from-your-unit)):
`docs\seat-climate\podglad\podglad.cmd` opens the app at http://localhost:8078 with buttons for a simulated car: seat belts,
temperatures, ignition. The design notes and the car test are in [docs/seat-climate](../../docs/seat-climate) (in Polish).

## Credits

Built on [idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) by cauliflowermossgrape (MIT). Facts about the
car's signals, no code, came from [cockpit-plus-pl](https://github.com/bmw-apps/cockpit-plus-pl) (cabin temperature) and
IterioDev's [car-apps](https://github.com/IterioDev/car-apps) (steering wheel). Not affiliated with or endorsed by BMW AG.
