# Legal Competency Assessment & Development System

Live: https://nasirkhamlichi1-hub.github.io/lad/competency/

A working, browser-only build of the competency assessment blueprint: dictionary, job matrix (section × title),
multi-rater cycles (manager 60 / peer average 35 / self 5), capped attainment, signed gaps, priority matrix,
draft IDPs (70:20:10), section / department dashboards, career readiness and calibration.

## How data moves
- All HR data is stored in the HR user's browser (localStorage). Nothing is sent to a server. Export backups from Settings.
- Each rater gets one link that carries their assignment (compressed in the URL fragment, which browsers never send to servers).
- When a rater submits, the page gives a response code. HR pastes it into the cycle's **Import rater responses**.

## Files
- `data.js` — illustrative seed (32 competencies, 14 sections, 7 titles, 98 profiles, demo staff). Replace via Settings → Import.
- `engine.js` — pure calculation functions (also runs in Node for tests).
- `app.js` — the app.

## Production path
For real staff data, move storage and sign-in to the CLPD backend (`backend/`) behind UAE Pass, keeping `engine.js` unchanged.
