# ship-demo

The demo repo for [Ship](https://ship.aryansrivastava.dev): a small Vite +
React page. Ship fetches this repo, installs it with `npm ci` in a sealed
container, builds it with the network switched off and serves `dist/` on its
own subdomain for 24 hours.

The page reads its shipment id and departure time from the badge tag Ship
adds to every deployed page. It uses no cookies or local storage, because
Ship runs every site in a browser sandbox.

```sh
npm ci
npm run dev
```

Made by [Aryan Srivastava](https://aryansrivastava.dev).
