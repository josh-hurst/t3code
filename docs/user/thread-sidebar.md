# Working with threads

Use a separate thread for each task. Choose **New worktree** when a task needs its own Git branch and working directory; threads sharing a checkout share its branch, so T3 Code blocks branch switches while one is running.

## Filter the thread list

On web and desktop, open **Projects** beside Search. If you have multiple environments, expand **All environments** and uncheck the ones you want to hide. This also hides their drafts and search results. Check **All environments** to show everything again.

The app remembers your choices on this device. New environments appear by default. If you hide the last environment that contains your selected project, the filter switches to **All projects**. If you uncheck every environment, the app remembers the project and restores it when you select an environment that contains it.

## Start a thread

- **Web and desktop**: **New thread** opens the project picker when you have multiple open projects (unless the sidebar is filtered to one project). `Shift`-click to start in the current project. To reuse an existing worktree, choose **New thread in this worktree** from the branch toolbar.
- **Project order**: The picker lists pinned projects first, then the projects you started the most of your last 50 threads in; change how many threads count in **Settings → General → New thread project order**. Hover a project to pin or archive it (archiving keeps its threads, and the toast offers **Undo**).
- **Mobile**: **New thread** uses the current, filtered, or last-opened project. Disable **Settings → General → Use last project** to pick every time.
- **Defaults**: New threads inherit your last model and mode unless the project sets its own model default.

### Start without a project

Threads don't require a project. Pick **No project** (or press `mod+alt+n` on web/desktop) to start a scratch thread in `~/.t3/scratch/<date>-<slug>-<id>`.

- Deleting a scratch thread leaves its folder on disk.
- Git branch, worktree, and diff controls are hidden (and scratch threads are unavailable if your T3 data directory itself is inside a Git repo).
- Choose **Turn into project** from the thread menu to make the folder a project in place. To start a repository, choose **Initialize Git** in [Git actions](./source-control.md#show-git-actions).

### Start in the background and multi-model runs

- **Background start** (web/desktop): Press `Cmd+Enter` (macOS) or `Ctrl+Enter` (Windows/Linux) in a new thread to submit it and immediately open another draft with the same workspace mode and base branch.
- **Send and go to next** (web/desktop): Press the same shortcut in an existing idle thread to send and open the next thread in the list. After the last thread, it opens a new thread. If your send shortcut already requires `Cmd/Ctrl+Enter`, add `Shift`.
- **Same prompt, multiple models** (web/desktop, Git projects): `Shift`-click models in a new thread's model picker to select several. Sending starts a separate thread and worktree for each model.

## Move a thread on the same machine

Choose **Move to project…** from an idle thread's menu or the command palette. The thread keeps its conversation and link. The next message runs in the destination project folder. Files stay in the folder where you left them.

If a turn fails because its workspace folder is missing, T3 pauses sending and shows recovery options at the end of the conversation. If you restore the folder yourself, use **Check again** to re-enable sending.

- **Change project folder** opens the folder picker on the thread's machine. Threads that use the project folder pick up the new path. For a thread in a missing worktree, **Choose folder** changes that thread's workspace.
- **Continue without project** moves only this thread to an empty folder managed by T3 Code. Use **Move to project…** when you want to attach it to a project again.

## Sidebar layout and organization

On web and desktop, the sidebar files itself. Below your pins come **Needs you**, **Recent**, **Working**, **Later**, and **History**, each with its own order, so there is nothing to arrange by hand. The mobile app files its list the same way. To order active threads yourself, use [the classic sidebar](#use-the-classic-sidebar) (on mobile, **Settings → General → Classic thread list**).

- **Resize or hide** (web/desktop): Drag the sidebar's right edge past its minimum width to hide it; hover the left window edge and click or drag the handle to bring it back.
- **Floating sidebar** (desktop or a wide browser): Turn on **Settings → General → Sidebar → Floating sidebar** to move Threads around the workspace by its title, or click the pin to give the chat the full width. While unpinned, drag the title outside the app to open it in a separate window (browsers need popup permission; **Open sidebar in a separate window** does the same). To move it with the keyboard, focus the title, press Space, use the arrow keys, and press Space to drop or Escape to cancel.
- **Drop files onto a thread** (web/desktop): Drag files from your computer onto any thread row to open it and attach them to its composer.
- **Pin and drag**: Pin a thread from its menu, or drag it into **Pinned**; drag within Pinned to reorder. Dragging also unpins, settles (onto **History**), un-settles, and wakes (out of **Later**); a thread dropped below the pins goes to Needs you or Recent, wherever it belongs. A pinned thread is not settled automatically, and settling removes its pin. On mobile, use **Arrange threads** from a pinned thread's menu. Custom order syncs across devices (requires an up-to-date server).
- **Undo** (web/desktop): Unpinning, settling, snoozing, archiving, or discarding a draft shows a 5-second **Undo** toast (`mod+z`).
- **Titles**: Choose **Regenerate title** from a thread's menu, or customize title style in **Settings → Threads → Text generation → Thread title instructions** (global or per-project).

### Threads that need you

**Needs you** gathers threads waiting on an approval, an answer, or a guest, with a plan ready, with a question you have not read, or whose latest run failed. The thread that has waited longest comes first; pinned threads stay pinned and working threads stay in Working. A row leads with **Question** only while a question you read is still unanswered.

- Answering or settling takes a thread out. A question at the end of a reply holds the thread until you have read it; once you leave without answering, it moves to Recent and keeps its **Question** label. Mark the thread unread to put it back.
- The thread you have open stays where it is until you leave it or send it a message. A reply that arrives while it is on screen counts as read only when you leave.
- **Next** on the section header, or `thread.nextNeedsYou` (`mod+shift+u`), opens the next thread that needs you, then pinned threads that need you, then **Done** threads in Recent. It is also in the command palette.

### Thread groups (beta)

Enable **Settings → Labs → Thread groups** for each machine. The setting belongs to the machine, so web, desktop, and mobile all follow it. A group keeps threads with a shared goal together in the sidebar. Its threads can be in different projects and on different machines.

**Add to group** and **Move to group** hide a group once all its threads are settled. Reopen a thread to list the group again. Typing a listed group's name joins it. Typing a settled group's name creates a separate group.

- **Add threads** (web/desktop): Open a thread's sidebar menu and choose **Add to group…**. When the menu has more organize actions, it is under **Organize**. In the dialog, pick a group, or type a name and click **Create group**. **Remove from group** takes a thread out.
- **Add threads** (mobile): Long press a thread and open **More** (iOS) or **More → Organize** (Android). **Add to group** lists the groups to join and **New group…**, which asks for a name. When there is no group to join, **Add to group…** asks for a name right away. For a thread already in a group, **More → Group** (iOS) lists the other groups, **New group…**, and **Remove from group**; on Android, **Move to group** and **Remove from group** show.
- **Add several threads** (web/desktop): Select the threads and right-click one of them. Choose **Add to group**, then pick a group or **New group…**. When there is no group to join, **Add to group…** opens the same dialog. In both menus, **Add** becomes **Move** when the thread, or any selected thread, is already in a group.
- **Start a thread in a group** (web/desktop): Choose **New thread in group** in the group's **⋯** menu. It opens a draft that joins the group when you send it. When the group's threads are in more than one project or on more than one machine, pick where the thread starts. The draft is separate from the project's normal new-thread draft.
- **Drag** (web/desktop): In **Pinned** and **Active**, drop a thread on a group's heading or between its threads to add it. Drag a thread out of the group to remove it. Drag the heading to move the whole group.
- **In the self-filing sidebar**: **Active** is Needs you and Recent, **Snoozed** is Later, and **Settled** is History. Needs you and Recent order themselves, so use **Add to group** and **Remove from group** there; dragging only works with groups in **Pinned** and in [the classic sidebar](#use-the-classic-sidebar). Grouped rows look like the other rows in their section.
- **Threads an agent starts**: When a thread starts another thread, the new thread joins its group. If the first thread has no group, both join a new group named after it. This also applies to a thread started on a linked machine when both machines have the setting on. A fork joins the group of the thread you forked, and a thread with no group joins a new group with its first fork. Subagents, side chats, delegated tasks, and workflow steps do not join groups, and a thread one of them starts gets no new group. A thread you take out of a group stays out. If you take the first thread out, the next thread it starts joins a new group with it.
- **Ask an agent**: Agents can read each thread's group and add or remove threads, on this machine and on linked machines. Ask one to organize your threads, or schedule a task that keeps them organized. Agents can also choose an icon for a group.
- **What each row shows**: On web and desktop, grouped rows follow your sidebar row settings and show the provider icon without the model name. On mobile, rows show only the details that differ between the group's threads.
- **Collapse a group**: Click or tap its heading. Groups in **Snoozed** and **Settled** start collapsed. On web and desktop, a collapsed group shows its most urgent thread status in place of the count. Mobile shows a status dot. Working and waiting threads take priority over unread results. The thread you have open stays visible. Each device remembers which groups you opened or closed.
- **Act on the group**: Right-click the group's heading or open its **⋯** menu (web/desktop), or long press the heading or tap its **⋯** (mobile). It ungroups the group's threads, or opens **Edit group** to change its name and icon. Pin, settle, reopen, snooze, and wake act on the threads under that heading. **Unpin group** in **Pinned** unpins every pinned thread in the group, also threads in other projects and snoozed threads. Snoozed threads stay snoozed. A group with threads in more than one section has a heading in each. Each thread still has its own menu and hover controls. **Settled** lists a large group one page at a time: a count such as **10+** means more of the group's settled threads are below **Show more**.
- **Order**: A group stays in place while its threads run, ask for input, or finish, also with the **Working** section on. The first thread in the group lists first, and new threads join below the others. Snoozed and settled threads stay in their sections.
- **Snoozed groups**: A thread you add to a group whose open threads on that machine are all snoozed is snoozed with them, until the latest wake time set when it joins. Settled and archived threads do not count, and a thread that waits on you stays awake.

While the setting is off for a machine, its threads list as normal threads on every device, and its agents cannot see or change groups. The threads keep their groups, which show again when you turn the setting on. A group with threads on several machines shows only the threads from machines that have it on.

Mobile cannot start a thread in a group, drag threads, or add several selected threads to a group; use web or desktop for those. Threads on a machine with an older server cannot join a group until you update it. Rename and ungroup do not reach archived threads, or older settled threads this device has not loaded.

### Later and Recent

<a id="later-and-the-trail"></a>

**Later** holds threads you [put off](#snooze-options) and says what each waits for: a wake time, a re-check and its reason, **Set aside**, or **Standing check**. Threads with a time come first, soonest first.

**Recent** holds every other unsettled thread, most recently written to or finished first; opening a thread never reorders it. It shows the eight most recent, and a finished run you haven't opened is marked **Done** until you leave the thread or send it a message. Click the row below them, such as **5 more today, 3 earlier**, to see the rest grouped by day, and use **By day** in the header to switch to project groups. Hover a time to see exactly when it happened.

**Clear** in the Recent header, or `thread.clearTrail` (`mod+alt+s`), moves every thread in Recent except the open one to History. One **Undo** brings them all back. In the command palette, choose **Clear recent threads**.

### Working section

Threads that are running, or waiting on subagents, watched PRs with checks still running, monitors, or background commands the agent says it is waiting on, sit in **Working**, the thread you last sent work to first. A dev server an agent leaves running does not keep a thread there. A thread moves to Needs you when it finishes, fails, or needs input.

In the classic sidebar, the section starts collapsed and **Settings → General → Working section** (per device) turns it off. While it is on there, a thread that returns from Working goes to the top of the active list and the others keep their order. On web and desktop, you can still drag threads to reorder them. On iOS and Android, the same switch appears once **Classic thread list** is on.

### Focus on one project

`sidebar.focusProject` (`mod+alt+p`) limits the sidebar to the open thread's project, the same as picking it in the project filter; press it again for all projects. A row under the search field names the project, with **×** to clear it and a count such as **3 elsewhere** when threads in other projects need you.

### Hide projects

On web and desktop (per device), click a project's eye button in the project filter, or choose **Hide** from a thread's or folder's menu. Hidden projects are crossed out in the filter. Picking a hidden project, or opening one of its threads from a link, history, or the command palette, shows it again.

### Changes not out yet

The **Changes** button in the sidebar footer picks a recently active project, showing its uncommitted files and unpushed commits, and opens its [Changes](#history-every-topic) view. Use the filter icon in the menu to hide projects from that list. Thread rows carry no publish, commit, or check label: an agent that cannot go on until you act raises it as a question, which puts the thread in Needs you.

### Choose what shows under a thread's title

Turn on **Settings → Threads → Text generation → Summarize latest reply** to give each thread a one-line summary of what its latest finished run did. The environment writes one per finished run with its **Reply summary model**, so each run costs one short generation.

- Rows name their project above the title unless the sidebar shows one project or groups by project.
- In Recent, Later, and History, the summary follows what is still to do, such as **Question** or **Follow up**; in Needs you, it follows why the thread is there, showing the approval's command or the open question. Hover a row for the full summary.
- While a thread works, its subtitle shows the plan step in progress, its latest progress update, or the request. Running subagents get a live status line, refreshed about once a minute with the reply summary model, even with summaries off.
- Without a summary, **Settings → General → Thread row details** (web/desktop) shows **Branch**, **Latest message**, or **Both**. The mobile **Classic thread list** does not show summaries.

### Nest threads under a parent

Nest a thread under another so settling the parent settles it too. On web and desktop, drag a thread onto another and nudge it right until the row shows **Nest**, or choose **New child thread** from a thread's menu (it nests once you send its first message). **Remove from parent** takes it back out.

A nested thread still files itself by its own status: under its parent while both sit in the same section, and on its own, naming its parent, elsewhere. One that is still working, waiting on a question, or holding a queued message stays put when its parent settles. Undoing the parent's settle brings back the threads it settled with it.

### Use the classic sidebar

Turn on **Settings → General → Classic sidebar** on web and desktop (per device) for the earlier layout: an active list you order by hand, then Working, Snoozed, and Settled at the bottom. It brings back the options that only apply there: **Working section**, **Needs you section** (**Above all projects**, **In each project** folder, or off), **Finished threads in Needs you**, and grouping by project.

#### Group threads by project (beta)

With the classic sidebar on, enable **Settings → Labs → Boring sidebar (group by project)** on web/desktop (per device) to group active threads into collapsible project folders. Pinned threads stay above; Snoozed and Settled stay below. Drag a thread within its folder, or drag folders to reorder them (this sets **Settings → General → Project order** to **Manual**). Drag a folder onto the chat box to link the project's folder, or a thread to mention it. Threads cannot move between folders or be pinned or settled by dragging in this mode.

On mobile, turn on **Classic thread list**, then **Settings → Labs → Group by project**. Tap a folder to open or close it; **Arrange threads…** in a thread's menu still reorders them.

## Settle, snooze, and archive

Settling is optional on web and desktop: a thread you leave alone moves down Recent and settles itself. Settled threads are listed under **History**, grouped by the day they settled.

| Action      | When to use          | Effect                                                                                                                                                                                         |
| ----------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Settle**  | Task is done for now | Moves to **History** (**Settled** in the classic sidebar); stays searchable; any new message reactivates it. Closes idle terminals (and stops actions with `stopOnSettle: true`).              |
| **Snooze**  | Defer until later    | Moves to **Later** (**Snoozed** in the classic sidebar) until wake time (thread keeps working in the background). Wakes early on approvals, a new question once read, errors, or new messages. |
| **Archive** | Out of the way       | Leaves sidebar and search; lives in **Settings → Archive**. Refuses new messages (including from agents and scheduled tasks) until unarchived.                                                 |

> Tip: If a scheduled task targets a thread, settle it instead of archiving—archiving causes scheduled runs to fail.

### Settlement rules and hooks

- **Automatic settlement**: By default, environments settle threads after 36 hours of inactivity (the setting counts days and accepts halves, so `1.5`; an environment that already has a value keeps it) or when their linked PR merges/closes (even while your apps are closed). Active work, pending questions/approvals, waited-on background work, a snooze, and a pin block auto-settlement. Configure rules in **Settings → Threads** (per environment or **All environments**), including **Keep threads with a PR**.
- **Per-thread override**: Open a thread's menu → **Auto-settle behavior → Never** to exempt a single thread.
- **Drag-to-settle** (web/desktop): Press and drag down/up from a thread's **Settle**, **Un-settle**, or **Wake** button to act on a contiguous range (`Esc` cancels).
- **Offline settle/snooze**: Queues locally (**Pending** / **Waiting to sync**) and syncs on reconnect; remote changes take precedence if the thread changed in the meantime.
- **Worktree cleanup on settle**: Enable **Run in the thread's worktree when the thread settles** on a project action (or `"runOnSettle": true` in `t3.json`), e.g. `cargo clean`, to reclaim disk space automatically in worktree threads.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

### Settling early

A thread you are unlikely to write in again settles sooner than the inactivity setting. Once you have read its latest reply, T3 Code estimates the chance you come back from how long it has been quiet, how long it ran, how many messages you sent, and what you have done in its project since (messages in its other threads and a publish). Work in other projects does not count. The classic sidebar settles by the same rule.

- **Timing**: Nothing settles early in its first hour and a half. After that, a low-chance thread settles if you have worked in its project since and it is not a long one; others settle once their chance is close to none, and any thread you have read settles after a day quiet.
- **What holds a thread**: A pull request keeps the full wait. An unread question keeps it from settling on its own, and a thread stays at least an hour and a half after you read one. A thread you looked at in the last hour and a half also waits; looking means at least 15 seconds with the window in front of you (on mobile, the app open). After two hours without a message from you in any thread, early settling pauses until an hour and a half after you next write.
- **Settling soon**: A thread within an hour of settling shows **Settling soon**, then counts down in its last half hour. Click the label (on mobile, the row's menu) and choose **Dismiss** to put it off for three hours, doubling with each dismiss before its next activity. The open thread offers **Keep open**, which turns auto-settle off for it; the details panel shows the time left and the switch to turn it back on.
- **While you were away**: Threads that settle on their own while T3 Code is in the background end Recent with one line, such as **Settled 3 while you were away**. Click it to open History, or **Undo** to bring them back and keep them until they have new activity. In History, such threads say **Auto settled**; **Un-settle thread** brings one back.

### Snooze options

Customize presets in **Settings → Threads → Snooze options** (durations like `3 hours` or times like `9:00 PM tomorrow`), or pick **Snooze → Custom…** for an exact date/time or duration. **Snooze → Indefinitely** keeps a thread snoozed until you wake it (it still wakes early on approvals, questions, errors, or new messages). Choose **Wake thread** to bring a thread back early.

### Set aside

**Snooze → Set aside** keeps a thread in Later with no wake time until you bring it back or it needs you. `thread.setAside` (`mod+alt+l`) sets the open thread aside or brings it back; it is also in the command palette. **Undo** puts it back where it was.

### Re-check with a question

When an answer isn't ready yet, such as test results that need a day, choose **Snooze → Re-check with a question…**, pick a time, and write the question. **After the next publish** waits until you [mark the project published](#history-every-topic), then asks an hour later. At that time the question goes to the thread's agent, which works on it without you, and the thread comes back when the run finishes.

- An agent can schedule its own re-check when you ask for something it can't answer yet. The thread moves to Later once you've read the reply and left, but only if the reply asks nothing of you. If a re-check finds nothing new, the agent can chain another (**Re-check 2 of 3**); set how many in **Settings → Threads → Unattended re-checks**. Writing to the thread starts the count again.
- The details panel shows the question with **Edit** and **Cancel**; you can also cancel from the thread's menu or the command palette.
- On mobile, Later rows show the same labels, and you can set a thread aside or cancel a re-check or [standing check](./project-settings.md#standing-checks) from a row's menu. Scheduling either needs web or desktop.

## Link a pull request

The server automatically links open PRs matching an unsettled thread's branch. On web/desktop, right-click any PR link in a thread and choose **Link to thread** or **Unlink from thread** to override it.

Merging or closing a PR can settle the thread if you opened it there, checked it out there, or linked it yourself. This also applies to other PRs in the same stack. While any linked PR is open, merging or closing another PR cannot settle the thread.

An agent can also designate a PR for review when it launches a dedicated thread. That PR can settle the review thread even in a separate worktree. A fork keeps the PR link but loses the review designation. Asking for a review in an existing thread or having the agent link a PR for context doesn’t give it that designation.

## Find and reference work

- **Command palette** (`Cmd/Ctrl+K`): Searches threads across connected environments by title, branch, PR, project, and message contents (use `"exact phrase"` for exact matches), and by what a thread did when [thread summaries](#choose-what-shows-under-a-threads-title) are on. Topics whose title and outcome match are listed too, marked **Topic:**, and open where the topic started. On mobile, use the thread list search (or `Cmd+K` on iPad with a keyboard).
- **Copy reference**: Copies the linked PR URL if one exists, otherwise a thread link that pastes into any composer as a thread chip. Use **Copy → Thread** (or **Copy thread** on mobile) to force a thread link, or **Thread ID** for scripts and the `t3` CLI.

## History: every topic

With [thread summaries](#choose-what-shows-under-a-threads-title) on, each finished reply is filed under a topic of its thread. A topic is a whole job: a thread gets a second one only when you turn to unrelated work. History and Mark published need a server that keeps topics.

- **History page**: **All** beside the sidebar's History label, or `history.open` (`mod+shift+y`), lists every topic from every thread, newest first, under day labels. Search matches titles and outcomes; chips limit it to one project. Click a topic to open its thread where it started, or **Latest result** for its last reply. **Add older threads…** files threads from before topics were kept: it picks a project and range, shows how many summary-model calls it will make, and runs only when you press **Start** (you can cancel and resume).
- **Unpublished**: Lists topics whose work waits on a publish. An item clears when a later reply says it is done or when you press **Done**. After you publish, press **Mark published** for a project, or run **Mark this project published** from the command palette, to clear those items and start re-checks that wait for a publish. **Undo** puts the items back. An agent you tell "I've published" marks it for you.
- **Changes**: With a project chosen, shows what its main checkout holds that is not out yet: uncommitted files by topic, then a changelog of your commits since the last publish and for each publish before it (weekly for a project never marked published). The summary model writes one changelog per publish when you open the view; with summaries off, commits are listed as they are. **Not pushed** marks work on no remote. A file sits under the last thread that edited it or ran a command naming it, so it can be wrong when several threads share a checkout; threads in their own worktrees are left out.
- **Contents**: A thread with two or more topics lists them under **Contents** in its details, each with its outcome; click one to jump to where it started. The conversation's jump rail marks where each topic begins. Fix the grouping with a topic's **⋯** menu (**Rename**, **Merge into**) or a message's **Topic** button (move it and its reply to another topic or a **New topic…**), each with **Undo**. **Split this thread into topics** in the command palette regroups the whole thread with three short model calls and keeps your manual changes.
- **Mobile**: **All** beside the thread list's History label opens the same screen, with Unpublished, search, **Mark published**, and **Done**. Tap a thread's title (iPhone and iPad) or **Contents** in its settings sheet to list its topics. Mobile does not rename or merge topics.

## Usage limits, subagents, and thread details

- **Usage limits**: When a provider hits a rate/usage limit (**Limited**), press **Resume** in an empty composer after reset (or send a message). If the provider reports a reset time, choose **Resume at reset** or **Snooze until reset**—or enable defaults in **Settings → Threads** (**Resume after usage limits** / **Snooze until limits reset**). If the provider refuses a scheduled resume without giving a new reset time, T3 Code retries after 2, 5, and 15 minutes. Choose **Cancel auto-resume** or stop the thread to cancel the next retry.
- **Subagents**: Follow delegated work in the conversation or tap the agent count beside the collapsed work duration on mobile. On web and desktop, you can also use **Lineage** or the right panel's **Subagents** tab. With proactive panels enabled, the tab opens automatically when a new subagent starts. After you dismiss it, it stays closed until another subagent starts or you reopen it. Stopping a parent thread also stops its delegated subagents. Subagents started internally by the provider are read-only. Message the parent thread instead.
- **Running dev servers** (web/desktop): The thread details card lists local servers started by the thread's terminals or Claude agent with their ports. Click one to open it in the browser panel, or **Stop** to end it (macOS/Linux only).
- **Customize thread details**: Right-click the thread details card or open **Settings → Appearance → Thread details** to show or hide rows. [Git actions](./source-control.md#show-git-actions) is hidden by default on web and desktop.

## Open a thread beside the one you are in

On web and desktop, subagents, side chats, and [threads on linked machines](./remote-access.md#read-a-linked-machines-threads) open as a tab in the right panel by default so your main thread stays visible.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

- Hold `Cmd`/`Ctrl` while clicking (or middle-click) to open in the main view instead.
- Change the default in **Settings → Chat → Open subagents and side chats in**.
- From a right-panel tab, choose **Open in main view** to promote it.
- On mobile, they open in the inspector where available, or full screen otherwise.

## Pop a thread out

To keep a thread in view while you work elsewhere, choose **Open in new window** from its sidebar or header menu, or **Open thread in new window** in the command palette. It opens in a floating glass window with its own composer; choosing it again focuses that window. In a browser, allow pop-ups for the site.

- Click the thread name at the top to switch to another thread or start a new one; links and the command palette work there too, while Settings, other pages, and browser previews open in the main window.
- On desktop, the window stays on the Space where it opened. On macOS, tiling window managers such as yabai float it when it opens.
- Choose **Open in main window** from its menu, or close the window, to send the thread back.

## Side chats

Ask a quick side question about a thread without polluting its history. A side chat starts with the parent thread's context, folder, model, and permissions while the parent keeps working.

- **Start** (web/desktop): Send `/side <question>` or `/btw <question>`, or choose **Side chat** from the right panel's **+** menu.
- **Ask about a passage** (web/desktop): Select text in an assistant message and click **Ask in side chat**. A new side chat opens with the selection quoted in its composer. Nothing is sent until you send it, and the parent thread's draft stays as it is. The action shows once the thread's worktree is set up, and needs a server that supports side chats.
- Side chats stay in their original project. To continue in another project, choose **Fork from this response** under a reply, then move the new thread. On web and desktop, **Context from** links back to the thread that supplied the side chat's context.
- **Find later**: Listed under **Side chats** in thread details (web/desktop) or above the composer (mobile); hidden from the main sidebar.
- **Bring results back**: Click **Add to chat** in the side chat, or `@`-mention its title in the parent composer (not readable by external OpenCode servers).
- **Lifecycle**: Closing an unused side chat deletes it. Deleting or archiving the parent thread deletes or archives its side chats.
