# Project 112 🌲

**A zombie survival game made by a 10-year-old and his dad.**

We drew a map with a clearing in the middle and trails going off in every direction. Then we had an idea. What if you climbed the watchtower to get away from the zombies… and they climbed up after you?

They do.

![Project 112 main menu overlooking the watchtower in the moonlit forest](docs/screenshots/menu.jpg)

## One forest, seven trails

Play solo or bring up to three friends on the same network. Scavenge supplies, pick a trail, and hold the camp at the end. Keep the generator running, watch the windows at the hunting lodge, and don't turn your back on the lake.

Survive the last wave and the bunker unlocks. Open the doors, click the white light, and you'll land back in the clearing to pick another trail.

![Zombies rush down the lantern-lit trail outside Survivor Camp](docs/screenshots/gameplay.jpg)

## Play locally

With Node.js 24 installed, run these commands from the project folder.

```sh
npm ci
npm run dev
```

Open the local address printed in the terminal, usually [localhost:5173](http://localhost:5173). Use a desktop browser with a mouse and keyboard.

**Playing together?** Choose **Multiplayer → Host lobby**. Friends open the network address shown in the lobby, enter the six-digit code, and ready up. The host starts the run. Everyone clicks **Enter Forest**.

| Keys | What they do |
| --- | --- |
| WASD · Mouse | Move and look around |
| Shift · Space · C or Ctrl | Sprint, jump, crouch. Tap crouch at sprint speed to slide |
| 1 · 2 · Mouse wheel | Select primary, secondary or cycle the two while moving |
| F · E | Flashlight, interact |
| J · I · H | Map, inventory, bandage |
| Esc | Open the menu. Co-op keeps running! |

Start with the Trail Pistol in slot 2. Hold **E** at a route’s first radio, then tap **E** to take your personal weapon case. Drag guns into either slot in **I**. The [co-op guide](docs/MULTIPLAYER.md#playing-the-seven-routes) lists the weapons along each route.

## Shooting range

Pick **Shooting Range** on the title screen, or open `/?range=1`. You carry all twelve guns with unlimited reserve ammo. Scroll or press 1-9, 0, - and = to change guns. Press B for inspection or night light, V for quarter speed, Z for five zombies, X to clear them, G to turn protection off and H to hide the controls. Pause and choose **Return to Title** to leave.

## Build the game

Run `npm run build` to create the browser game in `dist/`. The developer Codex and Creature Lab stay in the workspace. The in-game field guide stays in the menu. For co-op, the lobby server runs separately. Use `npm run preview` to test the built game with the lobby on your local network.

We're still building and playtesting together. [Patch notes](CHANGELOG.md) · [Co-op guide](docs/MULTIPLAYER.md) · [Trail map](docs/multiplayer/trails.jpg)
