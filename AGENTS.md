# Zombie Forest project instructions

## Keep a shared patch log

Read the latest entries in [CHANGELOG.md](CHANGELOG.md) before changing this project. Before finishing a task that changes the game, art, audio, tools, documentation, Codex, or project workflow, append a short patch note to that same file. This applies across assistants and sessions, even when no Git commit is made. Read-only work and unimplemented ideas need no entry.

- Write from the player's or maintainer's perspective. Group related changes, include important numbers and controls, and distinguish implemented work from remaining limits.
- Re-read the end of the log before appending. Preserve other sessions' entries. When several agents share a task, the coordinating agent writes the final notes once.
- Use the local date in Los Angeles and a unique, descriptive title. Keep previous headings stable. Record later fixes, reversals, or corrections in new entries.
- Point to relevant project files and screenshots with relative links. For visual changes, capture and share in-game screenshots where possible. State what you actually tested, including any unverified behavior.
- Identify relevant Zombie Forest Codex entry slugs from `codex/data/export.json`, or describe a needed new topic. Use `none` for a change with no Codex impact. A reference asks for review and does not claim the database is up to date.
- Run `node tools/patch-notes.mjs --check` after appending. Keep one bullet per line. Use one or more of **Added**, **Changed**, **Fixed**, or **Removed**. **Limits** is optional.

```md
## YYYY-MM-DD · Short patch title

- **Changed** What changed and how it affects play or development.
- **Files** [Relevant source](path/to/file)
- **Checks** What passed, failed, or remains untested.
- **Codex** `existing-slug` or a short description of a new topic.
```

The root log is the shared history. Keep sync bookkeeping separate. A routine that only reads notes or reconciles the Codex from them should not create another note for the same work. See [Codex maintenance](codex/README.md#project-patch-notes).

## Routine commits and pushes

The owner wants completed changes committed and pushed to the public GitHub repository `johncpakin/project112`. Unless the user asks otherwise, do this at the end of each coherent, verified change, including the patch note and any requested screenshots. Work on the current project branch, check the destination and existing changes first, and stage only the files for the task. Leave unrelated work intact.

Review staged files, new media, screenshots and commit metadata before pushing. Use the GitHub username and verified GitHub no-reply address for commit authorship. Keep family names, contact details, machine paths, real network addresses, credentials, personal recordings and local Codex data out of the public history. Keep third-party attribution intact. Never force-push. Confirm the remote branch points to the new commit and report any blocked or unpushed work.
