# Orca Agency

## Your AI chats, organized for agency work

Organize Claude and Codex conversations across workspaces, client folders, and split panes. Select specific subscriptions for new terminals, give each account a clear nickname, and monitor team and personal usage without switching apps.

**[Download the latest release](https://github.com/brooksgolden/Orca-Agency/releases/latest)** · [What's new](https://github.com/brooksgolden/Orca-Agency/releases) · [Upstream Orca](https://github.com/stablyai/orca)

The current 1.4.1078 download is for **Windows ARM64**. The [earlier Windows x64 build](https://github.com/brooksgolden/Orca-Agency/releases/tag/v1.4.1008) remains available.

![Four sample PowerShell panes in an organized Orca Agency workspace](media/agency-overview.png)

_Demo workspaces captured in the app. Example names and content keep private client work out of the screenshots._

## Track every subscription in your pod 🐬

Studio and Personal are example nicknames for two Claude subscriptions, and Team and Solo are example nicknames for Codex. Pick which subscription runs each new terminal and set nicknames to keep accounts clear. The status bar shows separate session and weekly percentages and reset times for each account when available.

![Bottom status bar showing separate session and weekly usage percentages and reset times for Claude and Codex accounts](media/subscription-usage.png)

## Keep your chat pod in order 🐬

| Feature                                                                                                                                                                                                                                                                               | See it in Orca Agency                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Open chats as branches**<br><br>Keep related conversations organized under their parent workspace. Workspaces with several chats gather them into tidy branches, while a single chat stays clean without an extra child row.                                                        | <img src="media/open-chats.png" alt="Workspace options menu with View chats and Open chats as branches" width="420">                                                    |
| **Workspace options at hand**<br><br>Keep workspace controls visible at the top of the sidebar. Group workspaces by Project, Status, or PR, sort workspaces by Recent activity, and adjust workspace filters anytime.                                                                 | <img src="media/workspace-options.png" alt="Workspace options menu showing grouping, sorting, and filter controls" width="420">                                         |
| **Group regular project folders**<br><br>Group local workspaces into Project folders to organize client work. Folders work right away on ordinary directories without requiring a Git repository.                                                                                     | <img src="media/project-sidebar.png" alt="Sidebar showing ordinary local folders grouped by project without Git" width="320">                                           |
| **Arrange the work around you**<br><br>Use halves or quadrants. Move panes, swap occupied positions and combine tabs again. Keep related conversations together while giving each task the space it needs.                                                                            | <img src="media/four-panes.png" alt="Four demo workspaces arranged in quadrants" width="480">                                                                           |
| **Restart the terminal. Keep the conversation.**<br><br>For a verified local Codex session in the same account, restarting resumes the saved conversation with current launch settings. Reopening also uses the selected workspace folder. Account changes retain their confirmation. | <img src="media/resume-conversation.svg" alt="Saved chat to restart to current settings to the same conversation" width="480"><br><sub>Conversation flow diagram.</sub> |
| **Native Windows ARM64**<br><br>A native build for Windows on ARM, including the terminal runtime. The local speech component is omitted. Native architecture is supported; terminal slowdowns remain under investigation.                                                            | <img src="media/native-arm64.svg" alt="Native ARM64 Windows app and terminal runtime" width="480"><br><sub>Architecture diagram.</sub>                                  |
| **Navigate with your mouse**<br><br>Mouse side buttons follow the same **Back and Forward history** as the toolbar arrows. Return to the previous view, then move forward again.                                                                                                      | <img src="media/mouse-workspace-history.png" alt="Mouse side buttons labeled Back and Forward for workspace history" width="480">                                       |

## Smoother sailing for busy terminals 🌊

Daily use feels noticeably more responsive, though occasional terminal stalls still happen and no comparative speed benchmarks exist.

The downloadable Windows ARM64 package is verified [v1.4.1078](https://github.com/brooksgolden/Orca-Agency/releases/tag/v1.4.1078), featuring interactive typing priority and open-source interface improvements under the MIT license.

- **Less disk activity:** Reuses saved chat scans, caps title lookups, and cancels outdated scans.
- **Responsive interface:** Moves heavy background tasks off the main thread and reduces redundant sidebar checks.
- **Fair terminal output:** Prioritizes interactive typing feedback and rotates visible terminals so busy panes do not monopolize rendering.
- **Task priorities:** Runs background tools and automations below interactive typing.
- **Cleaned-up workers:** Retires finished automation processes after a grace period.
- **Windows updates:** Cuts unnecessary screen redraws, runs native ARM64 code, and fixes console input and restore handling.

Build safeguards separately check available memory and keep build stages bounded. These protect development workloads; they are not runtime speed claims.

Everyday workspace details

- **One name everywhere:** Rename a chat in the sidebar and its tab follows.
- **Open the file an agent mentions:** Relative file links resolve against the chat's workspace, with safeguards for ambiguous matches.
- **Choose when you're Done:** Opening a completed conversation for review keeps it Done until you submit a new prompt.
- **Less toolbar clutter:** The Command button is off by default, with a setting to enable it where supported.

## Updates and review

This release pins upstream Orca main commit 2313300 from December 17 2026. Upstream additions and Agency fixes were manually tested across five packaged UI user journeys on installed ARM64 builds before publication.

## Download and development

Use the [release page](https://github.com/brooksgolden/Orca-Agency/releases/latest) for available packages, architecture, installation instructions and verification results. Mac and Linux release binaries are not yet verified for this fork. Intermittent terminal stalls and activity indicator discrepancies remain known issues.

Orca Agency is an independent, unofficial fork of [Orca](https://github.com/stablyai/orca). It retains the upstream MIT license, with no OpenAI or Anthropic affiliation. See the [upstream README](README.upstream.md), [update process](docs/agency/weekly-updates.md) and [license](LICENSE).
