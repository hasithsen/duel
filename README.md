# KNOCKOUT

A 45-second boxing bout in the browser. Find another player, or spar immediately if the gym is empty. The fight is decided on the server, so both corners see the same punches.

Jabs are fast. The cross is slow, long, and the one that ends rounds. Block as a punch is leaving and it can hit nothing. Slip the big ones. For the last ten seconds every clean shot hits harder.

## Play locally

```bash
npm install
npm test
npm run dev
```

You need Node.js 20 or newer. Open the URL Wrangler prints. Use two windows and **Find a fight** to play each other. **Quick spar** starts a bout on your own.

| Action | Keys | Gamepad |
| --- | --- | --- |
| Move | A D or arrows | Stick |
| Jab | J or Z | A |
| Cross | K or X | Y |
| Slip | W or up | B |
| Block | Space, L, or down | X or triggers |
| Leave | Esc | |

On a phone, the stick and four buttons show up during the bout.

## Deploy

```bash
npx wrangler login
npm run deploy
```

The Worker serves the page. Two Durable Objects run the gym: one lobby pairs fighters (and sends in a sparring partner after a short wait), and one room per bout simulates the round at 30 ticks a second over WebSockets.

Wins and streaks stay in the browser. Sound is synthesized. There is nothing to configure beyond a Cloudflare account that can deploy Workers and Durable Objects.
