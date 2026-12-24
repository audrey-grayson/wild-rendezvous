# Wild Rendezvous

Pick up to six home cities and some travel days, and see everywhere you could all fly on Frontier with a GoWild pass on the same day. Results appear on a map, as a graph, and in a list.

It is a static site with no backend, accounts or API keys. It is unofficial and not affiliated with Frontier Airlines.

## Reading it

| | Connections | Destinations |
|---|---|---|
| Gold | Nonstop | Everyone can get there nonstop |
| Coral | 1 stop | Everyone can get there, at least one with a stop |
| Lilac | International, days unconfirmed | Everyone can, if the operating days line up |
| Blue | | Some of you can |
| Pale green | | Only one of you can |

Nearby airports count as one city (for example JFK, LaGuardia, Newark and Islip), but a connection always uses a single airport.

## This is a forecast, not live availability

Frontier has no public schedule or GoWild seat feed, so the site predicts flights from US Bureau of Transportation Statistics (BTS) records. For a chosen date it looks at the same weekday in the newest published month and in the same calendar month last year.

Odds come from a backtest: predicting January and March 2026 from October 2025 plus the same month in 2025.

| Label | Rule | Actually flew |
|---|---|---|
| Solid | On at least 75% of those weekdays in both months | 84-87% |
| Maybe | Regular in the newest month only, or regular last year and seen recently | about 40-60% |
| Long shot | Occasional recently, or only last year | about 25-40% |

Things to know:

- Odds are per flight. A 1-stop trip needs both flights to operate.
- Times come from the most recent matching past flight and will drift.
- BTS publishes only monthly counts for international routes, so those have no days or times.
- Routes too new to appear in the records are missing.
- 1-stop trips are built here from two flights with at least a 60 minute layover. Frontier may not sell every one as a single fare.
- Very long detours are left out.
- Peak days are those Frontier lists for the 2027 pass.

## Development

```
npm install
npm run dev
npm test
npm run data    # rebuild public/data from BTS (Python 3.10+, downloads about 400 MB)
```

`refresh-data.yml` runs that rebuild twice a month and redeploys if anything changed. `deploy.yml` publishes every push to `main`; set Settings > Pages > Source to "GitHub Actions" first.

## Data and credits

Flights: [BTS On-Time Performance and T-100 International Segment](https://www.transtats.bts.gov/). Airports: [OurAirports](https://ourairports.com/data/). Map shapes: Natural Earth and US Census via world-atlas and us-atlas. Fonts: Barlow and Bowlby One (OFL).
