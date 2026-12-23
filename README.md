# DARKGAME: Tournament of Legends

A 3D fighting game that runs in the browser, on desktop, tablet and phone.

**▶ Play the demo: https://game.rednox.net**

[![A fight in DARKGAME](docs/fight.jpg)](https://game.rednox.net)

Pick one of 12 fighters, beat eleven opponents in a row, then the boss. The best run goes to the leaderboard. No sign-up: choose a nickname and play. The interface is in Russian. [Описание на русском](README.ru.md).

| Pick a fighter                        | On a phone                            |
| ------------------------------------- | ------------------------------------- |
| ![Fighter selection](docs/select.jpg) | ![A fight on a phone](docs/phone.jpg) |

## Controls

| Action                                   | Keyboard              | Touch      |
| ---------------------------------------- | --------------------- | ---------- |
| Move, jump                               | `A` `D` `W` or arrows | left stick |
| Strike, hold for a heavy one             | `J`                   | Удар       |
| Block, press right before a hit to parry | `K`                   | Блок       |
| Special, when charged                    | `L`                   | Спец       |

## How it works

- **Fight core** (`src/game/core`): plain JavaScript, integer maths, fixed 60 ticks per second, its own random generator. The same seed and inputs always give the same fight, in the browser and in Node.
- **Rendering** (`src/game/render`): three.js, cloth, sparks, post-processing and several quality levels for weaker devices.
- **Sound** (`src/game/audio`): synthesised with Web Audio, no audio files.
- **Server** (`server`): Node with no npm dependencies, `node:http` and `node:sqlite`. It replays the recorded inputs with the same core and counts the score itself.
- **Interface**: Vue 3 and Pinia.

More detail, in Russian: [CONTRACT.md](CONTRACT.md) for the project and API, [src/game/SPEC.md](src/game/SPEC.md) for the engine.

## Run it locally

Needs Node 22.13 or newer.

```bash
npm ci
npm run build
npm start        # http://127.0.0.1:8080
```

For development run `npm start` and `npm run dev` side by side. Checks: `npm test` and `npm run lint`.

**The fighters move differently from the demo.** The demo uses motion clips from Adobe Mixamo, which may be used inside a game but not redistributed as files. They are not in this repository, so a local build falls back to poses generated in code.

## Credits and licences

Parts of the rendering and sound code are ported from [Shinobi Duel](https://starknightt.github.io/shinobi-duel/) by Prasenjit Nayak (MIT). The full list of third-party work is in [src/game/THIRD_PARTY.md](src/game/THIRD_PARTY.md) and [public/licenses.txt](public/licenses.txt).

No licence has been chosen for the rest of the code and the models yet, so all rights are reserved.
