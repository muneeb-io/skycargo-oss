# Windows Setup Guide · SkyCargo OSS

A field-tested path for Windows 11 + MSYS2 UCRT64 (Git Bash / MSYS2 shells).
Everything here came out of real setup runs — follow it top to bottom and the
project starts cleanly.

## 1 · Toolchain

| Tool | Version | Install |
|---|---|---|
| Bun | 1.4.x (required by `npm run dev`) | `powershell -c "irm bun.sh/install.ps1 | iex"` |
| Node | ≥ 20 (only for the npm/tsx fallback) | winget / nodejs.org |
| Git Bash / MSYS2 UCRT64 | any recent | git-scm.org / MSYS2 |

Persist Bun on the UCRT64 PATH:

```sh
echo 'export BUN_INSTALL="$HOME/.bun"' >> ~/.bashrc
echo 'export PATH="$BUN_INSTALL/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
bun --version   # → 1.4.x
```

## 2 · Project location — NOT Downloads / OneDrive

Running the dev server from `Downloads/` (or any OneDrive-synced folder)
makes Turbopack stall on *"frequent file updates"*: OneDrive and Windows
Defender touch files (`desktop.ini`, scan timestamps) and Turbopack treats
each touch as a source change. Keep the repo in `C:\dev` or `%USERPROFILE%\projects`
and add a **Windows Defender exclusion** for that folder
(Windows Security → Virus & threat protection → Exclusions).

## 3 · Moving the project out of Downloads (when mv refuses)

Windows file locks (node.exe / bun.exe / antivirus handles) make MSYS2 `mv`
fail with *Permission denied*, and plain `robocopy /E /MOVE` fails because
MSYS converts `/E` into `E:/`. The working sequence:

```powershell
# 1 · kill the node processes holding the folder
powershell -c "Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force"

# 2 · robocopy with MSYS path conversion disabled
MSYS_NO_PATHCONV=1 robocopy "C:\Users\<you>\Downloads\skycargo-oss-main" "C:\dev\skycargo-oss" /E /MOVE
```

If `rm -rf` on the old folder then reports *Device or resource busy*, close
the shell session that has it as CWD and delete via Explorer
(Shift+Delete). After the move always re-run:

```sh
bun install && bunx prisma generate
```

(a path change invalidates the generated Prisma client paths).

## 4 · npm install-script gating

npm's new install-script gating blocks the esbuild / Prisma postinstalls.
Approve them once (or accept the `allowScripts` block already in
package.json):

```sh
npm install-scripts approve esbuild
npm install-scripts approve @prisma/client
npm install-scripts approve @prisma/engines
npm install-scripts approve prisma
npm rebuild esbuild
```

## 5 · One-command bootstrap

```sh
sh scripts/setup.sh     # toolchain check · .env · install · db push · seed-if-empty
npm run dev             # → http://localhost:3000   (admin/admin · gha/gha · agent/agent)
```

`setup.sh` prefers Bun; without it, it auto-creates `prisma/package.json`
(`{"type": "module"}`) so the node + tsx fallback compiles the seed scripts
as ESM (no "top-level await is not supported with the cjs output format").

Anything else — see [SETUP_TROUBLESHOOTING.md](SETUP_TROUBLESHOOTING.md).
