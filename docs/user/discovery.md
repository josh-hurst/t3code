# Discovery

Discovery is a board for research projects: mathematics, science, any work where agents chase an open question instead of shipping a change. It answers three things at a glance: what needs you, how far along each idea is, and what happened to everything that stopped.

Discovery is turned on per project. Projects without it work exactly as before.

## Turn it on

Run **Open Discovery** from the command palette, pick the project, and press **Turn on Discovery for this project**. Once any project has a board, a telescope button in the sidebar footer opens it.

Agents in that project's threads now have the board's tools. You do not need to explain them: tell an agent what you are after and what counts as worth the effort, and it writes the goal to the board. The first thread to do that becomes the **lead thread**.

## Read the board

Each tile is one idea. Its name comes first, then a coloured status:

| Status                  | Meaning                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| Waiting on you          | An agent asked you something and is holding until you answer.      |
| Verified win            | The result holds, and a thread on a different model checked it.    |
| Blocked                 | Stopped by something inside the work, such as a scorer that fails. |
| Waiting on someone else | An outside person or service has to reply.                         |
| Slow                    | Being worked on, with no recent gain.                              |
| Getting closer          | The measure moved lately.                                          |

Below that are the idea's steps, with the current one opened up, and what the result would be worth. The tiles that most need attention come first.

**Needs you** lists the questions agents are waiting on. Your answer is sent to the thread that asked. **For you to do** lists things only you can do, such as sending a message to someone.

Write in the box at the bottom to send a thought or a rule to the lead thread.

## How hard was it tried

Open a tile to see every way the agents named for attacking the idea, how many attempts each got, and four numbers T3 Code counts itself: ways tried, attempts, threads and models that worked on it, and whether another model checked the result. Agents cannot write those numbers.

The board holds agents to a few rules:

- Only a test or a cited source can kill an idea or close a way. A stop that is only argued for goes to the shelf as **Never tested**.
- If an agent asks to stop while a way has had fewer than three attempts, or was named and never tried, the stop is not recorded. It becomes a question for you: **Push harder** or **Let it stop**.
- A result shows as a win only after a thread on a different model records a check.

## The shelf

**Show** on the shelf strip lists everything that ended, with why, what would make it worth picking up again, and what it left behind. Filter by how it ended. Open an idea and press **Reopen** to put it back on the board; **Shelve** on an active idea moves it to the shelf.

## Computer and cloud

The panel beside the board shows the CPU, memory and disk of the machine the agents run on. Under it, **Cloud** lists the rented machines agents say they launched: what each is for, what it costs an hour, what it has cost so far, and when its shutdown timer ends.

T3 Code also asks AWS what is running, using the AWS command line on the machine the agents run on, and shows where the two disagree:

- a recorded machine AWS does not list, which usually means it ended and nobody marked it;
- a machine recorded as stopped that AWS still lists;
- machines running on AWS that no agent recorded on this board.

It reads one region, the one the AWS command line is set to, and never starts or stops a machine. **Mark stopped** only changes the record. Without the AWS command line, the panel shows what agents recorded and says it was not checked.

## Rules

**Rules** shows the goal and standing rules agents are given, and the small choices agents made for you in the last day. **Turn off Discovery** hides the board tools from agents and keeps everything on the board.

## Good to know

- The board is in the web and desktop apps. The mobile apps do not show it yet.
