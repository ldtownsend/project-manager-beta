# Project Manager (beta)

## What it is

A desktop workspace that puts notes, canvases, spreadsheets, Work Items and Claude Code in one window.
This beta runs from source: there is no installer, and you update it with `git pull`.

## Prerequisites

The steps below are for Windows 10 (1809 or later) or 11, in PowerShell. macOS works with the same steps.

Install these once, in this order. None of them needs Visual Studio, Python or other build tools.

1. **Git for Windows**, from <https://git-scm.com/downloads/win>.
2. **Node.js 24 LTS**, from <https://nodejs.org/>. Leave the installer's "Tools for Native Modules" box unchecked: nothing here compiles.
3. **pnpm 10**:

   ```powershell
   npm install -g pnpm@10
   ```

   Don't install pnpm 11 or later. pnpm 11 dropped the `onlyBuiltDependencies` setting this app relies on, so the install scripts of node-pty (the Terminal) and Electron wouldn't run.
4. **Claude Code**, which the app's Chats and Terminals run. You need a Claude subscription that includes Claude Code.

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

   The installer puts `claude.exe` in `%USERPROFILE%\.local\bin` but doesn't add that folder to your PATH. Add it to your user PATH:

   ```powershell
   $currentPath = [Environment]::GetEnvironmentVariable('PATH', 'User')
   [Environment]::SetEnvironmentVariable('PATH', ("$currentPath;$env:USERPROFILE\.local\bin" -replace ';+', ';').TrimStart(';'), 'User')
   ```

   Then open a new terminal and sign in:

   ```powershell
   claude /login
   ```

## First run

Keep the clone at a short path, such as `C:\src\project-manager`, so Windows' path-length limit stays out of the way.

Open a **new** terminal (so it has the PATH from the installs above), go to the clone, and run:

```powershell
pnpm run setup
pnpm dev
```

`pnpm run setup` installs the dependencies and downloads Electron; the Terminal's native parts come prebuilt. `pnpm dev` starts the app. Leave that terminal open while you use it, and close the app or press Ctrl+C there to stop it.

## Updating

From the clone:

```powershell
git pull
pnpm run setup
pnpm dev
```

Always run `pnpm run setup` after a pull, even when nothing seems to have changed: it takes a few seconds when the dependencies are the same, and it's what keeps them in step with the release.

To see which release you're on, and its release note:

```powershell
git describe --tags
git log -1
```

## Optional connections

Each of these is optional. The app works without them.

- **Google Calendar:** add it under Settings › Calendar, with the steps below.
- **Microsoft (Outlook) calendar:** in Outlook on the web, publish the calendar and copy its ICS link, then add it under Settings › Calendar as an ICS URL. Some work accounts don't allow publishing.
- **CalDAV calendars** (iCloud, Fastmail and others): add them under Settings › Calendar, with your user name and an app password.
- **Snowflake:** not in this release's Settings yet. A later release adds it under Settings › Connections.
- **T3 Code:** needed only if you switch Settings › Claude › Chat backend to T3. Install T3 Code 0.1.17 or later from <https://t3.codes/download> and open it once, then restart Project Manager.

### Azure DevOps Work Items

Work Items in Azure DevOps are synced through the Azure CLI, as the account signed in to it.

1. Install the Azure CLI:

   ```powershell
   winget install --exact --id Microsoft.AzureCLI
   ```

2. Close the terminal and open a new one, so it finds `az`. Then add the Azure DevOps extension and sign in:

   ```powershell
   az extension add --name azure-devops
   az login --allow-no-subscriptions
   ```

   `--allow-no-subscriptions` lets an account that has Azure DevOps but no Azure subscription sign in.
3. Open a new terminal again, and start the app from it with `pnpm dev`. Settings › Azure DevOps checks that `az`, the extension and the sign-in are in place.

### Google Calendar

A Google account reads your calendars through an OAuth client from your own Google Cloud project, made once:

1. In the Google Cloud console (<https://console.cloud.google.com/>), create a project, and turn on the **Google Calendar API** under APIs & Services.
2. Set up the OAuth consent screen with user type **External**, and add your own Google address as a test user.
3. Under Credentials, create an **OAuth client ID** of application type **Desktop app**, and copy its client ID and client secret.
4. In the app, open Settings › Calendar, choose **Add Calendar account**, then **Google**, paste both, and save. The browser opens for consent; the app asks only to read your calendars.

While the project's publishing status is Testing, Google ends the sign-in after seven days. The account then shows **Sign in again**, which goes straight back to the browser.

## Where your data lives

- **The app's own state** (recent Workspaces, window sizes, open tabs, connections) is in `%APPDATA%\desktop`.
- **Workspaces** are folders you pick, and your notes and Work Items are files in them.

Neither is inside the clone, so `git pull` never touches them.

To remove the app, delete the clone and `%APPDATA%\desktop`. Your Workspace folders stay where they are.

A Workspace in OneDrive works, but set its folder to **Always keep on this device**. Reading a cloud-only file downloads it first, and a folder that doesn't arrive in time shows as *unavailable* in the Explorer.

## Troubleshooting

- **`claude`, `az` or `t3` is not found**, or the app says one isn't installed. The app finds them only on the PATH of the terminal it started from. Check that the tool's folder is on your user PATH (for Claude Code, `%USERPROFILE%\.local\bin`), then close the terminal, open a new one, and start the app again with `pnpm dev`.
- **Electron failed to install correctly**, or its binary is missing. Delete Electron's unpacked files and run setup again, which downloads them afresh:

  ```powershell
  Remove-Item -Recurse -Force node_modules\.pnpm\electron@*\node_modules\electron\dist
  pnpm run setup
  ```

- **`pnpm.ps1 cannot be loaded because running scripts is disabled on this system`.** PowerShell's execution policy is blocking the `pnpm` command. Allow signed and local scripts for your own account:

  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

  Or run `pnpm.cmd` in place of `pnpm`.
- **Read aloud's local voice doesn't work on ARM Windows.** Its speech engine has no build for ARM. Choose the Azure voice under Settings › Speech instead.
- **Windows blocks the app or one of its parts from running**, on a laptop where app control (AppLocker or Windows Defender Application Control) blocks unsigned programs. The app runs unsigned files from the clone, so this is one for your IT department to allow.

## License

Project Manager's own code is under the MIT license in [`LICENSE`](LICENSE). The open-source inputs it is built from keep their own licenses, listed in [`NOTICE.md`](NOTICE.md). One dependency is not open source: the Claude Agent SDK, which is under Anthropic's terms.
