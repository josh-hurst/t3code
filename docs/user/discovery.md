# Discovery

Discovery runs research for a project on its own and keeps the record. You set a goal and choose the models. It works through one question at a time, follows up what looks promising, has results checked, and writes them up. You can read the board at any point to see what is running, what was found, what is dead and why.

## Start research

Run **Open Discovery** from the command palette, pick the project and turn Discovery on. The board opens with research paused. Nothing runs until you press **Start research**.

You are asked for:

- **The goal.** Say what you are looking for and what would count as a result. Every session reads it.
- **The models**, in order of preference. A model can be on this machine or on a [linked machine](./remote-access.md#link-another-environment). Add at least two, so that a different model checks each result.
- **How many sessions run at once.** Each one can work for hours on your own subscription.
- **Whether to look for new ideas.** When the queue runs short, a session searches for more questions that fit the goal.

**Pause** stops new sessions. What is already running finishes and its result is kept.

Add your own questions with **Add idea**, or ask any agent in the project to add one. Agents can also read the board, start and pause research, and change its models when you ask.

## Read the board

Each idea is one question. T3 Code works out where it stands from the sessions that ran on it, so no agent has to keep the board up to date.

| Section                      | What it holds                                                                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Needs you**                | Something only you can give. See [When it needs you](#when-it-needs-you).                                                       |
| **Running now**              | Threads that are working at this moment, with the model and what it last said. Other threads in the project count too.          |
| **Open but not working**     | Sessions that wait for a computation, another thread or their next turn.                                                        |
| **Not confirmed**            | Sessions on a machine that did not answer.                                                                                      |
| **Verified results**         | Results that passed an independent check, where a search of published work found no earlier match.                              |
| **Up next**                  | The queue, in order.                                                                                                            |
| **Waiting**                  | Ideas that wait for a reply, a date or for you.                                                                                 |
| **Dead ends**, **Set aside** | What was ruled out, already known or given up, and what you or an agent put away. Each shows the reason and the work behind it. |

Open an idea to see where it stands and why, what the result means and what to do with it, and every session that worked on it with its full report and a link to its thread. A thread that belongs to an idea links back to it from its header.

The search on the board covers ideas and the reasons they ended. **History** searches earlier threads and attempts.

In the sidebar, a trophy means a new result you have not opened, and a number means something needs you.

## What happens to an idea

A session keeps going until it has a result, or can say what it tried and why nothing is left. Its report decides the next step:

- **A result** goes to another session that tries to break it, and to one that searches for earlier work. If the check finds a gap, the author repairs it and it is checked again. Only then is it written up and listed as verified.
- **Progress** is continued in the same thread, and later in a fresh one that starts from the notes.
- **Nothing left to try** is not believed right away. The same thread is asked to go on, then another model starts fresh with the full record. An idea with more at stake gets more hours before it is given up.
- **Dead** has to survive another model that tries to overturn it.
- **A failed session** is retried. If a model has reached its usage limit, another one takes over, or the session waits for the reset.

None of these steps asks for your approval.

## When it needs you

A session can ask for three things: access to something, spending money, and contact with someone outside. Reading, computing, testing and choosing what to try next are never on this list.

The request says whether work goes on without it. Answer **Yes** or **No**, with a note if you like. The next session on that idea gets your answer. A thread can also ask a question of its own, which you answer in the thread.

Nothing is sent, published or submitted for you. When you have sent a result to someone, use **Mark as sent** so the board shows it.

## Steer an idea

Open an idea to leave a note, move it to the front with **Do this next**, or **Set aside**. A note reaches the research session that is running and every later one. Checks run without it, so they stay independent.

A dead or set-aside idea can go back in the queue with **Work on it again**. Say what the next session should try, if you know.

## If you used Discovery before

Your ideas, notes and threads move to the new board with research paused. Results and ideas that a test ruled out keep their ending. Everything else is under **From the previous board**: it was still open, or it was dropped without a test. When you start research, the first session reads the old threads and decides what to resume. Choose **Keep them set aside** to skip that. You can still open any of them later.

## Good to know

- Discovery only runs while T3 Code is running on the machine that holds the project. After a restart it picks up where it was.
- A linked machine needs a T3 Code version that has this board.
- **Machines** shows the load on this machine and any running AWS machines in the region its AWS command line is set to. It never starts or stops one.
- **Goal and models** is where you change the setup or turn Discovery off for the project. Turning it off keeps the record.
- The board is in the web and desktop apps. The mobile apps do not show it yet, but its threads open there like any other.
