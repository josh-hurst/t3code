# Discovery

Discovery is a board for research projects: mathematics, science, any work where agents chase an open question instead of shipping a change. It answers four things at a glance: what is being pursued next, what needs you, how far along each idea is, and what happened to everything that stopped.

Discovery is turned on per project. Projects without it work exactly as before.

## Turn it on

Run **Open Discovery** from the command palette, pick the project, and press **Turn on Discovery for this project**. Once any project has a board, a telescope button in the sidebar footer opens it.

Agents in that project's threads now have the board's tools. You do not need to explain them: tell an agent what you are after and what counts as worth the effort, and it writes the goal to the board. The first thread to do that becomes the goal's **lead thread**.

## Several goals on one board

A board can hold more than one goal, such as a mathematics problem and a patent search. Start each from its own thread: tell that thread what you are after, and it writes a separate goal with its own bar, standing rules and lead thread. Threads it starts work on the same goal without being told.

The board groups its ideas under each goal, and each goal has its own box for talking to its lead. **For you to do** still collects everything in one place. An idea that no goal's threads took up is listed under **No goal**; ask an agent to file it under the right one.

## Read the board

Each goal opens with a sentence or two on where it stands, written by the thread that runs it. Under that are its ideas, and everything about an idea is on its own card: how far along it is, what the goal does on it next, and anything it needs from you.

An idea that needs you comes first, as a card the width of the board with the question inside it. The rest are tiles in the order the goal plans to work on them. Ideas the goal is holding, not pursuing, are counted in one line under the tiles, and **Show** lists them.

**Ask for an update** sends the lead thread a request to write where the goal stands again, ask any open question with its options explained, and rewrite ideas that are wordy or that list no steps after the current one. It asks for records only, not research. Use it after importing old threads, or whenever the board looks out of date.

Each tile is one idea. Its name comes first, then a coloured status:

| Status                  | Meaning                                                            |
| ----------------------- | ------------------------------------------------------------------ |
| Waiting on you          | An agent asked you something and is holding until you answer.      |
| Verified win            | The result holds, and a thread on a different model checked it.    |
| Blocked                 | Stopped by something inside the work, such as a scorer that fails. |
| Waiting on someone else | An outside person or service has to reply.                         |
| Slow                    | Being worked on, with no recent gain.                              |
| Getting closer          | The measure moved lately.                                          |

Below that are the idea's steps from the first to the finish: the ones done, the step being worked on with its measure, and every step still ahead. Then what the result would be worth.

The last two marks are the board's own, and no agent can tick them. **Checked by another model** is ticked once a thread on a different model has recorded a check. The goal's finish, such as **Problem solved**, is ticked only on a verified win. An idea that passed every test an agent set for it still shows both as open, so a tile never reads as nearly finished when the result has only been vetted.

The steps come from the goal's **stages**, which the lead writes once for each kind of idea the goal produces, along with what the finish is called. The last stage of each list is where an idea sits when its result is true but its measure has not reached the goal's bar yet. An agent only says which stage an idea is at, and the board lists the rest as work still ahead. When the lead rewrites the stages, every idea on them shows the new ones. A decision of yours is never a stage: the idea waits at the stage it is in. A tile says **Later steps not listed** when an agent listed its own steps and stopped at the current one although nobody has checked the result yet.

Tiles are kept short on purpose. Open one for the idea's background, the result of each finished step and everything that was tried.

## Answer without opening a thread

You should rarely need to open a thread. Everything that needs you is answered on the idea's own card:

- A question comes with a button for each option, the one the agent recommends first. Beside each button is what choosing it leads to, and under the first is why the agent recommends it. Press one, or press **Something else** to type an answer the buttons do not cover. The answer goes to the thread behind the work, and the idea goes back to work.
- **Talk it through** opens a chat about that question inside the card, for when you want an option explained or want to push back before you choose. It is a side chat with the lead's context, so it knows the work but does not fill the lead's thread, and it neither answers the question nor starts any work. The replies appear in the card.
- An idea that is waiting on you with no question filed has **Go ahead**, which tells the agent to do what it recommended, and **Shelve it**.
- Open any idea and write in its box to say what to do next, push back or add a hunch. It goes to the top-level thread that works on that idea, and the reply appears under the box.
- **Talk to the lead** at the bottom of each goal sends a thought, a question or a rule to that goal's lead thread. What you wrote and what the lead said back stay there, in order.

**For you to do** lists things only you can do, such as sending a message to someone.

## Leave it running

A goal keeps working while you are away. You do not have to keep a thread open or check in.

- You talk to a goal's **lead** thread. Once the goal has other threads, the board starts a **deputy** thread under the lead, on the lead's model, and links it beside the lead on the board.
- When a thread on the goal finishes a run, the deputy is told, not the lead. It reads the result and decides what happens next: start the next thing itself, or bring it to the lead. The lead hears only what matters, so its thread stays readable.
- What you tell the lead that changes the work, the lead passes to the deputy.
- When the goal stops while its plan still has a move that is not waiting on you, the board sends the deputy back to that move. A goal worked by its lead alone has no deputy, and the lead is sent back instead.
- A question does not stop the rest. The agent files it on the idea's card and carries on with whatever does not depend on the answer. When you answer, the thread that asked is told and picks the work up again.

What stays waiting is only what is yours: an idea that shows **Waiting on you**, and anything waiting on someone outside.

If the goal is sent back twice and nothing new is recorded, the board leaves it alone and says so on the goal, so a stuck agent cannot spend the night repeating itself. It is sent back again as soon as work is recorded.

**Pause** on a goal stops the board from waking any of its threads and tells the lead and the deputy to stop; **Resume** starts it again. A run that hits a usage limit or an error is not retried by the board, and the computer has to stay awake.

## How hard was it tried

Open a tile to see every way the agents named for attacking the idea, how many attempts each got, and four numbers T3 Code counts itself: ways tried, attempts, threads and models that worked on it, and whether another model checked the result. Agents cannot write those numbers.

The board holds agents to a few rules:

- Only a test or a cited source can kill an idea or close a way. A stop that is only argued for goes to the shelf as **Never tested**.
- If an agent asks to stop while a way has had fewer than three attempts, or was named and never tried, the stop is not recorded. It becomes a question for you: **Push harder** or **Let it stop**.
- A result shows as a win only after a thread on a different model records a check.

## The shelf

**Show** on the shelf strip lists everything that ended, with why, what would make it worth picking up again, and what it left behind. Filter by how it ended. Open an idea and press **Reopen** to put it back on the board; **Shelve** on an active idea moves it to the shelf.

When an idea ends, by your **Shelve** or by an agent, the threads that worked on it are settled. A thread that still works on another idea stays, and so do a goal's lead and deputy.

## Import old threads

Drag a thread from the sidebar onto the board, or select several and drag them together. They collect in a tray at the top. **Start import** opens a new thread in the project with the request written out: pick the model and send.

The agent reads each thread and its sub-threads and records what it finds, one idea at a time, so the board fills while it works. Imported ideas are marked as such when you open them. Their ways and attempts are the reading agent's account of the old threads; which threads and models worked on an idea is still checked by T3 Code, and the thread that did the reading is not counted.

- Each idea is filed under the goal it worked toward. If the board has no such goal, the agent adds it from what you wrote in the old threads. The goal's lead is the top-level thread that ran the old work, not the thread that did the import.
- Where old work stopped on a call only you can make, the agent files that question so you can answer it from the board.
- Old stops are not turned into questions for you. They go to the shelf, as killed only where the thread ran a test or cited a source.
- An idea that is already on the board from live work is never overwritten by an import.
- Only threads on the same computer as the board can be dropped.

## Computer and cloud

The panel beside the board shows the CPU, memory and disk of the machine the agents run on. Under it, **Cloud** lists the rented machines agents say they launched: what each is for, what it costs an hour, what it has cost so far, and when its shutdown timer ends.

T3 Code also asks AWS what is running, using the AWS command line on the machine the agents run on, and shows where the two disagree:

- a recorded machine AWS does not list, which usually means it ended and nobody marked it;
- a machine recorded as stopped that AWS still lists;
- machines running on AWS that no agent recorded on this board.

It reads one region, the one the AWS command line is set to, and never starts or stops a machine. **Mark stopped** only changes the record. Without the AWS command line, the panel shows what agents recorded and says it was not checked.

## Rules

**Rules** shows each goal with the standing rules agents are given, the stages its ideas go through and a link to its lead thread, and the small choices agents made for you in the last day. **Turn off Discovery** hides the board tools from agents and keeps everything on the board.

## Good to know

- The board is in the web and desktop apps. The mobile apps do not show it yet.
