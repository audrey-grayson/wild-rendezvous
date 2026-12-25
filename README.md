# Wild Rendezvous

Pick up to six home cities and some travel days, and see everywhere you could all fly on Frontier with a GoWild pass on the same day. Results appear on a map, as a graph, and in a list.

It is a static site with no backend, accounts or API keys. It is unofficial and not affiliated with Frontier Airlines.

## Reading it

| | Connections | Destinations |
|---|---|---|
| Gold | Nonstop | Everyone can get there nonstop |
| Coral | 1 stop | Everyone can get there, at least one with a stop |
| Pink | 2 flights, booked separately | Everyone can, but someone needs two bookings |
| Lilac | International, days unconfirmed | Everyone can, if the operating days line up |
| Blue | | Some of you can |
| Pale green | | Only one of you can |

Nearby airports count as one city (for example JFK, LaGuardia, Newark and Islip).

Home cities are destinations too. If anyone else can fly to one, it always shows, even when not everybody can; the person who lives there just hosts. Hover over a home city to see who can fly in.

### Getting home

By default a place only counts for someone if they can also fly back to their own home city within 3 nights. You can change the number of nights or turn the check off. Each origin is checked separately, people may return on different days, and the color reflects the hardest journey in either direction. Places that everyone can reach but not everyone can leave in time are listed as left out.

### One stop or separate bookings?

- **1 stop:** both flights use the same airport, with a layover from 45 minutes up to the longest-layover setting (8 hours by default). The flight records don't say which connections Frontier sells, so it may not offer every one as a single trip.
- **Booked separately:** a change of airport within one city, with at least 3 hours between flights. A delay on the first flight won't protect the second.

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
- Connections happen within one day; overnight layovers aren't included.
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
