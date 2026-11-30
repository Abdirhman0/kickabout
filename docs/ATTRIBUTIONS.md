# Attributions

Third-party data, fonts, icons and libraries used by Kickabout (formerly PitchWorld). One heading per workstream; append only.

## Simulation (sim workstream)

| Source | Used for | Licence / terms | Credit shown |
|---|---|---|---|
| [SkillCorner Open Data](https://github.com/SkillCorner/opendata) (A-League 2024/25 broadcast tracking + dynamic events) | 2D replay clips | MIT License; SkillCorner asks to be credited | "Data: SkillCorner Open Data" under every clip |
| [Metrica Sports sample data](https://github.com/metrica-sports/sample-data) (anonymized games 1–3) | 2D replay clips | No licence file; README asks for responsible use and acknowledgement of the source | "Data: Metrica Sports sample data" under every clip |
| [StatsBomb Open Data](https://github.com/statsbomb/open-data) incl. 360 freeze frames (FIFA World Cup 2022, UEFA Euro 2024) | Freeze-frame moments | StatsBomb open-data terms: name StatsBomb as the source and use the StatsBomb logo | "Data: StatsBomb Open Data (360)" under every clip. **Logo still to add** from the StatsBomb Media Pack before any public use |
| PFF FC World Cup 2022 (optional, not present) | 2D replay clips when supplied | Terms accepted on request | "Data: PFF FC" |
| [kloppy](https://github.com/PySport/kloppy) | Parsing Metrica (and PFF) tracking | BSD-3-Clause | – |
| [bullmq (Python)](https://pypi.org/project/bullmq/), [boto3](https://github.com/boto/boto3), [psycopg](https://www.psycopg.org/), [NumPy](https://numpy.org/) | Worker runtime | MIT / Apache-2.0 / LGPL-3.0 / BSD-3-Clause | – |
| [Lucide](https://lucide.dev/) icons in the replay controls | UI | ISC | – |

Pitch markings are drawn from IFAB Laws of the Game dimensions (no third-party artwork).

## Live frontend (live workstream)

| Source | Used for | Licence / terms | Credit shown |
|---|---|---|---|
| [CesiumJS](https://cesium.com/platform/cesiumjs/) incl. bundled NaturalEarthII imagery | 3D globe | Apache-2.0; Natural Earth imagery public domain | Cesium credit line on the globe |
| [Natural Earth](https://www.naturalearthdata.com/) admin-0 countries 1:50m (`apps/web/public/geo/countries-50m.json`, simplified) | Country borders, labels (en/tr/ar names) | Public domain | Globe credit list ("Data attribution") |
| [Esri World Hillshade (Dark)](https://www.arcgis.com/home/item.html?id=1b243539f4514b6ba35e7d995890db1d) raster tiles | Globe relief layer (online, optional: `VITE_GLOBE_TILES_URL=none` disables) | Esri Terms of Use / ArcGIS Online basemap terms; attribution required; showcase only — re-check (ArcGIS Location Platform account) before any commercial launch | "Hillshade: Esri, USGS, NGA, NASA, CGIAR, GEBCO, …" in the globe credit list |
| [three.js](https://threejs.org/) + GLTFExporter | Build-time procedural stadium models | MIT | – |
| [StatsBomb Open Data](https://github.com/statsbomb/open-data) (historical replay bundle 2016-02-06, live backend) | Replay match day | StatsBomb open-data terms | REPLAY badge + attribution in the replay API |

## v2 Phase A (design system)

- Readex Pro and Big Shoulders Display (SIL OFL 1.1) via Fontsource, self-hosted.
- Phosphor Icons (MIT), Motion (MIT), Vaul (MIT), Sonner (MIT), react-day-picker (MIT).

## v2 release (data sources, fonts, libraries)

| Source | Used for | Licence / terms | Credit shown |
|---|---|---|---|
| [ESPN public site API](https://site.api.espn.com/apis/site/v2/sports/soccer) (scoreboard, summary) | Matches: fixtures, scores, events, lineups, stats, team logos | **Unofficial, undocumented endpoint**. No published licence. Used for a **private showcase only**. Logos and data remain ESPN's and the clubs'. A public launch needs licensed data (DECISIONS v2 Phase C) | "Data: ESPN" in the Matches footer |
| [TheSportsDB](https://www.thesportsdb.com/) (free **test key `123`**) | Kuwaiti and Gulf leagues, team badges for gaps | Free tier with the public test key. TheSportsDB asks for attribution. Badges are user-contributed artwork of the clubs | "Data & badges: TheSportsDB" in the Matches footer |
| [Open-Meteo](https://open-meteo.com/) forecast API | Extras: heat & weather check | Data **CC BY 4.0**. **Credit is required** ("Weather data by Open-Meteo.com" with a link). Free for non-commercial use | "Weather data by Open-Meteo.com" on the heat-check card |
| [Aladhan API](https://aladhan.com/prayer-times-api) | Extras: prayer times and clash warning | Free public API, no key. Credit given as a courtesy | "Prayer times: Aladhan" on the prayer-time card |
| [wsrv.nl](https://wsrv.nl/) (images.weserv.nl) | Logo relay. Used **only when the direct logo download fails** (`LOGO_FETCH_PROXY`, off by default). The cached copy lives in our MinIO | Free open-source image proxy (BSD-3-Clause code). No content licence of its own; logos keep their owners' rights | – |
| [Readex Pro](https://fonts.google.com/specimen/Readex+Pro) and [Big Shoulders Display](https://fonts.google.com/specimen/Big+Shoulders+Display) via Fontsource | UI text (Latin/Arabic/Turkish); scores and numbers | SIL Open Font License 1.1. Self-hosted | – |
| [Phosphor Icons](https://phosphoricons.com/) | All v2 icons | MIT | – |
| [Motion](https://motion.dev/), [dnd-kit](https://dndkit.com/), [Vaul](https://vaul.emilkowal.ski/), [Sonner](https://sonner.emilkowal.ski/), [react-day-picker](https://daypicker.dev/) | Animation, Extras tray drag & drop, sheets, toasts, date picker | MIT | – |
| [ui-ux-pro-max skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Design guidance and review checklists during development | MIT. **Not shipped**: no code or assets from it are in the app bundle | – |

The "Credit shown" lines in this table are **required** on the screens named. Those v2 screens (Matches, Extras cards)
are still being built, so check that each credit line is visible before any demo (see DEMO_SCRIPT pre-demo checklist).
