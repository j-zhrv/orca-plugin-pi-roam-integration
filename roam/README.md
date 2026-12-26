# Orca workspaces

Local Pi Roam companion for the Pi Roam plugin in Orca. Requires Pi Roam 1.12 and the coding app.

On the owner's local control channel, `orca-open` accepts an absolute local `folder` and optionally a previously returned `resume` id. It returns a session id, making a private session on This device if needed. It sends no prompt and registers no web routes. Orca keeps the association between workspace and id. Changing folders inside Pi Roam does not reset an existing session. Use New Session in Orca to start again at the original folder.
