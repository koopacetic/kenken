# kenken

Static, mobile-first KenKen runs. No build step. Serve the folder from any static host
(or run `python3 -m http.server`) and open `index.html`.

## Files
- `generator.js`: seeded puzzle generator and solver. Every puzzle is checked for a unique solution.
- `app.js`: presets, play, timer, sparkles, stats.
- `style.css`, `index.html`

## URL format (shareable)
`?p=ramp&seed=k3j9xq&i=2&seq=6.1_6.2_6.4_6.5_6.7_6.8`

- `p`: preset (`flat`, `ramp`, `grow`, `saw`)
- `seed`: run seed. Puzzle *i* is generated from `seed-i`, so the same link always gives the same boards.
- `i`: index of the current game in the run
- `seq`: games as `size.level`, separated by `_` (size 3–9, level 1–10)

`?learn` opens the guided how-to-play board (a fixed 3×3 with only + and −; its time isn't saved to your stats).

## Storage
- `localStorage` `kenken:v1:times`: solve times per board size + level (last 60 each)
- `localStorage` `kenken:v3:prefs`: preset settings
- `localStorage` `kenken:v1:wip`: the one in-progress puzzle (for resume)
- `sessionStorage` `kenken:v1:run:<seed>`: per-run totals
