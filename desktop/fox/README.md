# Kit the job fox 🦊

Kit is Job Collector's job-seeking bot. It lives in the server: on the schedule you pick on the Bots page
(every N minutes or hours, from 5 minutes up to a week, or on set weekdays and times), it runs your profiles'
searches and digs out each new job's direct apply link. This folder is its face: a small fox that always stays on
top of your other windows, on every workspace, and shows what Kit is doing as it happens.

## Start it

```sh
npm run fox            # start Kit now
npm run fox:install    # start Kit with your computer too (~/.config/autostart)
npm run fox:uninstall  # stop starting it with your computer
```

Then connect it: with Kit running, open **Bots** in the web app and click **Connect Kit**. The page hands Kit a
fox key through a small listener Kit runs on `127.0.0.1:47877`. The listener only accepts requests from pages on
your own computer (localhost), and only for this server. Kit checks the key with the server before it saves it.
If that doesn't work, use **Paste a key instead** on the same panel: make a key there and paste it into Kit's
window (right-click → Connect…).

The key only lets Kit read its status and news and start a sniff. It can't see your profiles, jobs or settings.
It is kept in `~/.config/job-collector-fox/config.json`, readable only by you.

## What you see

The line above Kit shows live status:

- while searching: `🔎 Searching <profile> (2/5) · 14 new · 0:12`
- while digging out apply links: `⛏ Apply links 6/19 · 4 found · 0:40`, with a progress bar
- in its spare time: `🔗 Company links 3/8 · 1 found` or `📄 Descriptions 2/8 · 1 found`
- otherwise: `⏳ Next sniff in 12:30 · 57 jobs`

Kit gets updates from the server as they happen (a stream). On servers without the stream, such as Vercel, it
asks every few seconds instead.

| Kit…                                          | means                                         |
|-----------------------------------------------|-----------------------------------------------|
| frowns and sweeps a magnifying glass, sniffs  | searching job boards right now                |
| studies a job post through the glass         | spare time: looking up the company's own apply link and missing descriptions of jobs already in your list |
| digs, dirt flying, chain links popping out    | finding each new job's direct apply link      |
| sits, plays with yarn, chases a butterfly or its tail, stretches, reads, washes | waiting for the next sniff (it changes every so often) |
| jumps with hearts + a bubble                  | found new jobs (click the bubble to see them) |
| droops                                        | the last sniff found nothing new, or failed   |
| sleeps in a nightcap (z z z)                  | the server isn't running, or Kit is turned off |
| tilts its head with a "?"                     | its key doesn't work, or the server needs a restart |

- **Click** Kit: what it's up to (next sniff, jobs waiting).
- **Double-click**: sniff now.
- **Click the line**: open the Bots page.
- **Drag**: move it (the place is remembered).
- **Right-click**: Sniff now, Open my jobs, Kit's settings, Connect…, Start with my computer, Hide for an hour, Quit.

The Bots page in the web app shows the same Kit: the drawing in `foxart.py` is copied line by line in
`public/foxart.js` (a test keeps them equal), and both pick what Kit does from the server's clock. So the fox on
your desktop and the one on the page work, play the same game and cheer at the same moment.

Needs Python 3 with GTK 3, which Ubuntu desktops already have (`python3-gi`, `gir1.2-gtk-3.0`). It runs as an X11
window (on a Wayland session through XWayland) so it can stay on top. The drawing is in `foxart.py`; run
`python3 desktop/fox/kit.py --help` for its options.
