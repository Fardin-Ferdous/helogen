# @helogen/ui

The Helogen components, used by both apps. Built only from the design tokens.

| Folder | What it holds |
| --- | --- |
| `src/components/` | The components (see table below) |
| `src/i18n/` | English and Bangla text, money and number formatting, text direction |
| `src/styles/ui.css` | Component styles (logical CSS, so right-to-left layouts mirror) |
| `test/` | Unit tests: markup, accessibility wiring, six states, languages, money maths |
| `gallery/` | A page showing every component, the browser audit, and screenshots |

| Component | Use it for |
| --- | --- |
| `AppShell` | Page frame: sidebar, top bar, content. Folds the menu behind a button on phones. Has a skip link. |
| `Sidebar`, `TopBar` | The 14-section navigation and the top bar (wallet, alerts, theme, language, profile) |
| `Button`, `IconButton` | Actions. A button whose action returns a promise locks until it finishes (no double submits). |
| `Card`, `Banner`, `StatusPill` | Panels, notices and statuses. Status always has a symbol, not colour alone. |
| `Money`, `Price` | Amounts from integer minor units (exact, no float drift); P/L with sign and arrow; stale-price warning |
| `TextField`, `SelectField` | Labelled inputs with hint and error wiring. Paste and password managers always allowed. |
| `Tabs` | Keyboard tabs (arrows, Home, End; flipped in right-to-left) |
| `StateView`, `DataTable` | The six states every screen needs, and tables that scroll inside their own box |

Commands (from the project folder):

```bash
npm test -w @helogen/ui      # unit tests
npm run ui:gallery                     # build the gallery page
npm run ui:audit                       # browser accessibility audit + screenshots
npm run verify:phase1                  # Phase 1 gate
```

Screenshots of every mode are in `gallery/screenshots/`.
