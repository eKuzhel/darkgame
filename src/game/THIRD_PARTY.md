# Сторонний код и материалы игры

## Shinobi Duel

Страница игры: https://starknightt.github.io/shinobi-duel/. Лицензия MIT, (c) 2026 Prasenjit Nayak.

Приёмы и куски кода перенесены на JavaScript и переработаны. В начале каждого такого файла стоит пометка:

- `render/materials.js`: контур и заливка света на бойцах;
- `render/cloth.js`: решатель ткани на частицах Верле;
- `render/post.js`: цветокоррекция, зерно, ударная волна, расслоение цвета;
- `render/util.js`: мелкие функции сглаживания;
- `render/fx/trail.js`, `render/fx/flashes.js`, `render/fx/particles.js`: след клинка, вспышки, искры;
- `session/loop.js`: цикл с фиксированным шагом;
- `audio/sfx.js`, `audio/mix.js`: звуки ударов, микшер и синтез.

Модели, текстуры, имена, иероглифы и арена Shinobi Duel не использовались.

```
MIT License

Copyright (c) 2026 Prasenjit Nayak

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## three.js

Пакет `three` 0.188.0, лицензия MIT, (c) three.js authors. Вместе с ним используются `GLTFLoader`, `SkeletonUtils` и `meshopt_decoder` (MIT, (c) Arseny Kapoulkine).

## Vue и Pinia

Интерфейс: `vue` ((c) Yuxi (Evan) You), `pinia` ((c) Eduardo San Martin Morote) и её зависимость `vue-demi` ((c) Anthony Fu). Лицензия у всех MIT.

## Шрифты

Montserrat ((c) The Montserrat Project Authors) для заголовков и Golos Text ((c) The Golos Text Project Authors) для текста. Оба под SIL Open Font License 1.1, файлы из пакетов `@fontsource/montserrat` и `@fontsource/golos-text` без изменений.

Тексты всех лицензий для игрока лежат в `public/licenses.txt`.

## Движения бойцов

`src/assets/game/anims/*.glb` собраны из клипов Adobe Mixamo. Их можно использовать внутри игры, в том числе коммерческой, но раздавать отдельно нельзя. Поэтому в публичном репозитории нет ни исходных FBX, ни собранных файлов `anims/*.glb`: без них игра работает на запасных позах из кода.

## Тела бойцов

Основа тела и маска губ для текстуры кожи взяты из MPFB 2.0.18 (MakeHuman). Авторы отдают данные MakeHuman под CC0. Само дополнение Blender под GPL-3.0-or-later: это инструмент сборки, его кода нет ни в моделях, ни на сайте.

## Сделано своими силами

`src/assets/game/arena.glb` и `src/assets/game/fighters/*.glb` построены скриптами Blender: одежда, доспехи, оружие, причёски и текстуры свои. Запасные арена и бойцы, оружие, эффекты приёмов и текстуры в `render/` собираются кодом игры. Логотип `src/assets/images/logo.svg` нарисован для игры с нуля, из него же берётся надпись на арене.
