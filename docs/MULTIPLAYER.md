# Local co-op playtest

## Start a room

1. Run `npm install` once if needed, then `npm run dev` on one computer. Open the Local URL Vite prints, usually [localhost on port 5173](http://localhost:5173/).
2. Select **Multiplayer → Host lobby**. Copy the six digits. The room lasts until its host leaves or the server restarts.
3. Open a second visible browser window or use the lobby's LAN address on another computer on the same network. Both players must reach the same server. On the second computer, localhost would point to that computer.
4. Guests select **Multiplayer**, enter the code, choose **Join lobby** and **Ready up**. Up to three guests can join.
5. Once everyone is ready, the host selects **Start run**. Each person clicks **Enter Forest** to capture the mouse. Guests start facing the host.

Keep the host window visible. A background tab can suspend the simulation. **Esc** releases the mouse for one person while the run continues. **End Run for All** or closing the host window sends everyone back to the title. Start a fresh room to change the group after launch.

If the address fails, check the Network URL Vite prints for the interface both computers share. The displayed address can be wrong on a machine with multiple interfaces. Select the code and copy manually if the browser blocks clipboard access. On a shared GPU, try **Settings → Frame Pacing → High FPS**. **F2** cycles the performance panel.

## Playing the seven routes

Press **J** to open the map. Inspect routes with **←** and **→**. Walking along a trail selects the route. The map and inventory leave the game running. After a successful defense, the squad can explore until someone activates the return bunker. The last bunker returns everyone to spawn and completes the expedition.

## Return bunkers

Follow the green marker after a camp is secured. On the watchtower deck, press **E** to descend first. At the threshold, press **E** to start the sliding doors. When they finish opening, aim at the white light and click, or press **E** again. Either the host or a guest can bring the whole squad back. The doors stay locked during the waves.

[Landmark and bunker screenshots](landmarks/index.html) · [Model credits](../public/models/landmarks/CREDITS.md)

The townhouse at Ash Hollow, service station and car at Relay Shack, and corrugated hangar at Motor Pool are exterior scenery. The seven return sites share the same optimized bunker wall. To rebuild the four imported models, use the commands in [tools/landmarks.mjs](../tools/landmarks.mjs) with the smaller original GLBs in `assets/raw/landmarks`.

![The seven trails and both crossovers on the field map](multiplayer/trails.jpg)

Every camp ends in [its own boss](CHARACTERS.md#camp-bosses).

| Route | First stop | Second stop | End camp | Radio → camp weapon |
| --- | --- | --- | --- | --- |
| A | Ranger Post | Ash Hollow | Survivor Camp · five waves, then The Bloodthirsty | MP5 → Auto |
| B | Relay Shack | Fuse Yard | Blackwood Generator Camp · restore power during blackouts | Double Barrel → AK |
| C | Roadblock | Motor Pool | Checkpoint Echo · hold the field against runners | P90 → M4A1 |
| D | Creel Station | Reed Blind | Lakeside Camp · enemies rise from the shallows | Uzi → Ember |
| E | Survey Camp | Toll Gate | Bridge Camp · cover three lanes as barricades break | Auto → M4A1 |
| F | Trap Line | Hide Rack | Hunting Lodge · guard the windows and door | Pump → AK |
| G | Signal Post | Firebreak | Fire Watchtower · build, climb and repair | Garand → Watchtower |

- Start with the Trail Pistol in slot **2**. Hold **E** for 1.4 seconds at an amber radio for a one-time squad resupply, healing and personal weapon cases. Tap **E** to equip yours. Taking a gun removes duplicate cases of that model for you until the next run. Signals alert nearby wanderers, except at Trap Line where you shut off a lure. A patrol leader and escorts guard the second stop. Defeat the leader for extra supplies. Completed stations turn green. Both stops are optional.
- Press **1** or **2** or scroll to switch between equipped guns, even while sprinting. Drag any gun to either slot in **I**. Spare guns stay in the 12-slot pack. Pistols take one slot, the Uzi, MP5 and P90 two, and rifles, shotguns and the sniper three. Loose items shift to make room, and a swap that can't fit says [how many slots it needs](screenshots/pack-no-room.jpg). At the [lodge](screenshots/lodge-kit.jpg), try putting the AK in slot 1 and the pump in slot 2.
- Run forward with **Shift**, then tap **C** or **Ctrl** for a 0.78-second slide. It costs 12 stamina outside an adrenaline burst. Hold crouch to stay low, or jump to cancel. Step over low rocks and fallen logs automatically. Jump toward higher boulders to get on top.
- Shoot the glass of a Lakeside, Bridge or Lodge lamp to put it out for the squad. A new run restores the lights. Trail markers stay lit.
- Switch between A1 and B2 or C2 and D2 along the marked connectors. The host leads navigation. A guest reaching the chosen end camp first can start it.
- Press **E** to collect gear or supplies. **I** shows personal inventory. **H** spends one bandage to restore up to 35 health. Carry up to five. Equipment stays unlocked through deaths. A fresh run restores loot and the starting loadout. Use `?arsenal=full` for the sandbox loadout, where every gun takes one slot.
- At Checkpoint Echo the four waves have 52, 76, 92 and 128 runners solo. Any squad gets 78, 114, 138 and 192. A cap of 36 live runners controls rendering cost. They spawn in front of the checkpoint. Stalled runners return to a clear lane with their remaining health. The last runner gets a marker.
- Anyone can start or restart the generator. The first start plays a layered synthetic voice cue. Any player can claim the single checkpoint seat or a spare belt. At G, hold **E** to build. Walk up to the stairs or press **E** at a ladder. Each person climbs independently. The first arrival on the deck starts the defense. Repairs on the deck are shared and limited to one per wave.
- During squad tests, the three-second respawn countdown shows how many players are alive. A death leaves the current encounter running, including when the host dies. A collapsed tower still needs rebuilding. Solo keeps its three lives and checkpoint retries.

![The guest's view of a teammate in the clearing](multiplayer/teammate.jpg)

## Implementation and test limits

Vite dev and preview serve an in-memory WebSocket relay at `/__lobby`. Each client sends movement and animation state up to 30 times per second. The host runs the campaign, enemies and shared camp logic and sends snapshots up to 12.5 times per second. Shots are separate events. Inventory cases are personal. Special equipment ownership and completed stops are shared.

Use a trusted local network. The build trusts guest movement and hit reports. There is no public matchmaking, persistence, host migration or mid-run reconnect. A static copy of `dist` alone cannot host a room. For a built playtest use `npm run build` followed by `npm run preview`.

The City Soldier uses the smaller 1K download as its source. Both variants have the same geometry. The runtime asset is about 961 KB with 18,560 triangles and one shared WebP atlas. Remote bodies use independent rigs, procedural movement and hand targets from existing game props. Legacy variants use visually similar standalone props. Hand poses are approximate. Bridge and lodge boards obstruct enemies while allowing players through. See [model attribution](../public/models/characters/city_soldier.txt) and [the rebuild script](../tools/char_city_soldier.py).

## Verification

- `node --test tools/*.test.mjs` covers rooms, traffic isolation, authority, pacing and rendering.
- `node tools/multiplayer_check.mjs` runs two Chrome clients against a running dev server. Optional arguments are the host and guest URLs. Set `CHROME` for a non-default Chrome path and `SHOTS` to an existing screenshot directory. The harness reports when it emulates pointer lock in headless Chrome. Check native mouse capture and sound on the actual devices.
- `node tools/game_sim/spider.mjs` tests the real route layout, crossovers, all 14 stops, regrouping and campaign completion. It advances past defenses to test transitions. Separate scripts in the same folder exercise individual defenses, including `checkpoint.mjs`, `outer.mjs`, `watchtower.mjs`, `generator_defence.mjs` and `generator_extra.mjs`.
- `node tools/game_sim/camp1_compare.mjs` compares solo camp behavior on the original layout fixture. The live game uses the seven-route layout.
