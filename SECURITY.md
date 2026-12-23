# Security

**Please don't report security problems in public issues.** Use *Report a vulnerability* on this repository's Security page.
Say what can happen, how to make it happen, and your version and system (*Settings → About*).

Only the newest version gets fixes.

## What Lumen promises
- Text from programs, files, plugins and AI never runs by itself, and can't pretend to be a command you typed.
- Nothing leaves the computer without you asking for it.
- Passwords and keys are kept only in the system's keychain, never in Lumen's files or error notes.
- A plugin can do what its install page says and nothing more.
- An SSH server whose key changed is never connected to silently.
- An update is installed only if it is signed with the project's key.

A way around one of these is a security problem.

## What it doesn't promise
- **The danger warnings are help, not protection.** They can't see inside scripts, aliases or variables.
- Programs you run have your rights, as in any terminal.
- Secrets are removed from AI requests as far as Lumen recognises them. That's why you see the text before it is sent.
- Claude Code, in the Agent panel, sends files to Anthropic itself. Lumen can't filter that.
