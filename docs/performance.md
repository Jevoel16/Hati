# Performance

## Budgets

| Budget                       | Target               | Now (2026-12-27)                                                                      |
| ---------------------------- | -------------------- | ------------------------------------------------------------------------------------- |
| Initial JavaScript (gzip)    | 170 kB or less       | 92.5 kB app shell; 2.0 kB landing (theme and analytics)                               |
| CSS (gzip)                   | -                    | 5.5 kB app; 4.8 kB landing                                                            |
| Lighthouse, mobile, all four | 90 or higher         | Home: 100 in all four. Sign-in: 100, except SEO 54 because it is `noindex` on purpose |
| LCP / INP / CLS              | 2.5 s / 200 ms / 0.1 | Home 0.9 s / not measured / 0. Sign-in 1.7 s / not measured / 0                       |

Sizes come from `npm run build`, scores from Lighthouse 13.9.1 on the deployed site. INP needs real visits, so Lighthouse can't report it; total blocking time was 0 ms on both pages. Update these after any change made for speed.

## What keeps it fast

- The landing page is plain HTML and CSS; its only script is the small page-view counter.
- The group page and its tabs are separate chunks, loaded only when a group is opened.
- One font family is loaded: Instrument Serif, self-hosted in `web/public/fonts` (SIL OFL), `font-display: swap`, with the Latin file preloaded. `font-size-adjust: 0.51` matches the Georgia fallback to its x-height, so headings do not jump when it loads. Body text uses the system font.
- Hashed assets are cached for a year (`vercel.json`).
- Every list endpoint is paginated (20 per page, 50 at most), and every join and sort column is indexed. The expense filters scan only the group's own expenses, found through its index: text search can't use an index, and one group's list is small.
- Balances are four grouped sums in one query; a page of expenses loads its shares in one extra query, not one per expense.
- Requests that are overtaken by a newer one are cancelled, and a live change refetches only the open tab.
