# Player animation checklist

Start with the **rifle** set, then repeat for a **two-handed pistol**. These describe poses to search for in Mixamo. Exact clip titles can vary. The [squad character](../src/player/remoteBody.js) already places hands on the [weapon grips](../src/player/remoteGear.js), so one rifle set can cover rifles, shotguns and compact guns initially.

## First batch

| Priority | Pose or action | Clips per weapon | What to look for |
| --- | --- | ---: | --- |
| 1 | Low ready, aiming idle | 2 | Relaxed breathing, muzzle down, then sights at eye level |
| 1 | Walk forward, backward, strafe left, strafe right | 4 | Face forward throughout, ideally with sights up |
| 1 | Forward run and full sprint | 2 | Gun carried across the chest, with a clear change of pace |
| 2 | Crouched idle | 1 | Keep both hands on the gun |
| 2 | Crouch walk forward, backward, left and right | 4 | Match the idle hip height and facing |
| 2 | Stand to crouch, crouch to stand | 2 | Include both ends of each transition |

Eight priority-one clips per weapon make a useful first delivery. For loops, keep the same stance, handedness and foot contact where possible. A mirrored strafe that moves the gun to the other shoulder is hard to blend.

## Transitions and traversal

- **Sprint to stop, start running, raise to aim and lower from aim.** These help with fast changes of direction and pulling up the sights at the end of a sprint.
- **Holster and draw.** Look for rifle to sidearm and sidearm to rifle, or separate stow and draw clips. The player can keep sprinting during a switch.
- **Low vault and waist-high mantle.** Look for a step over a log and a hands-assisted climb onto a low rock. One shared set is enough. Keep the full approach, contact and landing.
- **Jump takeoff, airborne loop and landing.** Optional if the supplied jump splits cleanly. A running jump with a weapon is useful.
- **Armed slide and recovery.** Optional. Look for a feet-first slide into a crouch or run with the gun kept clear of the ground.
- **Later polish.** Backward jog, aim turns left and right, rifle and pistol recoil, reloads and shotgun pumping. First-person weapons already have their own handling.

## Export

Use the same character for every download. Prefer **FBX Binary, 30 fps, Without Skin, no keyframe reduction**. Select **In Place** for looping travel if available. Keep the original translation for one-shot slides, vaults, jumps and climbs so the contact times can be measured. Include one T-pose with skin if using a different source character.

Keep raw FBXs in Downloads or the ignored `assets/raw/player/` directory, in separate rifle and pistol folders. The game does not load from either location. The supplied walk, run, sprint, lateral steps, jump, running slide, turn, roll and climbing references cover the unarmed basics. The current slide uses a procedural pose informed by the supplied Running Slide take. The new weapon-specific takes still need retargeting.
