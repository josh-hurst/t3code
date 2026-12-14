# Discovery

Discovery keeps the results, decisions and open questions for a research project together. Turn it on for the projects that need it. Your other projects keep their usual workflow.

## Turn it on

Run **Open Discovery** from the command palette, pick the project, and press **Turn on Discovery for this project**. Choose the project under **Discovery** in the sidebar to open its board. Use **Rules** to turn Discovery off and return its conversations to the usual lists.

Tell an agent what you are trying to find and what would count as success. The first thread to record the goal becomes its **lead**. You can start another goal from a separate thread in the same project. Each goal has its own lead, rules and plan.

## Find a conversation

Each Discovery project occupies one row. Expand the arrow for the lead, deputy and **All threads**. The project name opens the board. Select the request count to go straight to **Needs you**.

**Threads** includes active and finished research, side chats and older standalone assignments. Search by title, idea, role or model. To bring an older chat into the group, choose **Other chats**, open its menu and select **Group in Discovery**. To keep one in the usual list, select **Show in main sidebar**. **Use automatic grouping** undoes your choice. These choices are local to this device. They leave the work and its history alone.

## Catch up on results

Open **Updates** to see what changed. The board highlights one result per idea, with new results first. Pick a category to see the ideas behind its count. Select it again or use **Show all updates** to go back.

| Category           | What it means                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Verified wins**  | The agent reported success and a different model recorded a check of the result after the latest attempt.                                            |
| **Major advances** | A breakthrough removed a significant obstacle, or an agent reported reaching the target. The flag marks a result that still needs verification.      |
| **Progress**       | A measure improved, a step was completed or an agent recorded a finding. Where possible, the board shows the previous and current measures together. |
| **Blocked**        | Work has hit an obstacle. A **Setback** can mean a measurement failed or was excluded. Only **Needs you** asks for action.                           |

A new result stays highlighted until you press **Mark all as seen** on this device or later work supersedes it. This clears the new markers for the whole project, including collapsed highlights. The category counts include earlier results. **No new highlights** means you’ve caught up.

The symbol beside the project marks its most significant unseen result. Choose the symbol to filter by that outcome. The trophy counts unseen verified wins. Use **Show all updates** to return to the full feed. If several projects have updates, **Open Discovery** in the command palette chooses the project with the most significant unread result.

**Latest activity** shows recent reports, attempts, setbacks, decisions and messages in time order. Repeated reports are grouped together. A retracted win or a resolved blocker stays in the history with a **Previous** label and drops out of the highlights. Select a result to see the idea, the evidence and what happens next. Close it to return to the same place. For work that predates the history, the board can show the current report and completed steps without treating them as new discoveries.

## Handle what needs you

**Needs you** counts open questions, outstanding tasks and requests in a thread that require your input. The count changes as work comes in or gets resolved. A routine problem the deputy can handle stays with the deputy.

- Read the recommended option, why the agent chose it and what each choice would do. Choose an option or write your own answer with **Something else**.
- **Talk it through** opens a side chat with the lead’s context. You can ask for an explanation without answering or starting work. **Ask for options** requests the missing choices when an idea is waiting on you without a question.
- If you already answered elsewhere, use **Already handled** and confirm to close the question without sending another instruction. An early stop that needs your decision still requires an answer.
- **Possibly resolved** groups older questions from before agents could link a decision to a question. You’ll see the later decision on the same idea so you can judge whether it applies. These questions stay open for review and are excluded from the count. Choose **Original options** if you still want to answer. A current hold still takes priority.
- A new question stays in **Needs you** while other work continues. If the agent has started new work on this goal since asking, check the names before opening **Original options**. This helps you avoid starting the same work twice. If you answered in chat, the agent can record the outcome against that specific question. A new plan or a separate decision won’t clear it.
- Tick a task under **For you to do** when you finish it. You can undo this under **Recently completed**. Open a thread request to handle an approval or a question that requires the thread.

## Follow an idea

**Ideas** groups active work by goal. Search or filter by status. A tile shows the idea’s current step, latest measure and next move. Open it for the background, remaining steps, decisions, messages and attempts. You can send a suggestion straight from the idea.

When a result has supporting evidence, open the idea to see what was tested, how large the change was, where it applies, whether it could be valuable and what else is worth trying. Each assessment can have its own source. A repeat can confirm a measurement while its real-world impact remains unknown.

The lead sets the stages for each type of work. The last two marks track an independent check and the goal’s finish, such as **Problem solved**. Completing every planned step alone leaves these marks open. An idea that needs a decision stays at its current stage while it waits.

The goal panel shows where things stand and what is **Up next**. On a narrow screen open **Goal and lead**. Choose a goal to see its plan or **Talk to the lead**. After importing older work, **Ask for an update** asks the lead to refresh the records, explain open choices and fill in missing steps without launching more research.

## Check the next experiment

With an administrative session, open **Missions** to see the assignment, latest observation, blocker and next test for each idea. Expand **Methods ruled out** to see what was tried. Open a worker or an idea to read more.

With a paired research coordinator, **Still charged** shows the slots reserved for exploration, invention and persistence. A worker can report an end while its slot stays reserved until cleanup is confirmed. **Why these experiments?** compares the reservations with alternatives and explains skipped work. Reading or refreshing the snapshot never starts a job or changes priorities.

If a managed experiment loses its supporting files, **Evidence withdrawn** keeps the original verdict visible in history. Dependent tests and credit wait for the original evidence to be restored and checked again.

## Leave it running

A goal keeps working while you are away. You do not have to keep a thread open or check in.

- You talk to a goal's **lead** thread. When the lead has work to hand out, the board starts a **deputy** thread under it, on the lead's model.
- The deputy chooses experiments and starts workers as subagents. It takes significant findings, setbacks, changes of direction and decisions to the lead. Routine job receipts stay with the deputy.
- Select the thread counts in the goal panel to see who is working on each machine. **Active** follows running work and requests down each branch. Choose **All** to expand earlier assignments, or search for a conversation to reveal its path. Select a row to open it on the right machine.
- Counts include each conversation once, even in collapsed branches. **Finished** includes failed and interrupted runs. If a machine cannot confirm a status, the board lists it separately until you refresh or the connection recovers.
- What you tell the lead that changes the work, the lead passes to the deputy.
- When the goal stops while its plan still has a move that is not waiting on you, the board sends the deputy back to that move. A goal worked by its lead alone has no deputy, and the lead is sent back instead.
- A question does not stop the rest. The agent files it on the idea's card and carries on with whatever does not depend on the answer. When you answer, the thread that asked is told and picks the work up again.

If the goal is sent back twice and nothing new is recorded, the board leaves it alone and says so on the goal. New work lets the board try again.

**Pause** stops the board from waking the goal’s threads and asks the lead and deputy to stop. **Resume** starts it again. A run that hits a usage limit or an error is not retried by the board. The computer has to stay awake.

For a blind repeat, ask the deputy to start a fresh, scoped assignment containing only the frozen test and its inputs. T3 withholds the board, earlier thread context and T3 tools from this worker. A local blind worker can’t take follow-up messages. If the instructions change, ask the deputy for a fresh assignment.

A worker can still read files that its provider can access. For a fully isolated test use a workspace containing only the allowed inputs. If the worker encounters an earlier answer, record the exposure and use a fresh worker for the repeat.

For an independent check of a specific attempt, give the deputy a self-contained test and ask it to use a verifier on the board’s host. The verifier must use a different model. Its report needs the observation and a source. T3 checks the original assignment and run, and sets aside a result if the claim changed or the verifier saw an earlier answer. A refutation marks the idea blocked. A supporting check leaves the decision about the full goal open.

## Get an independent review

Open **Rules** and choose **Review now**. A fresh reviewer uses the first active lead’s model to examine results, open questions and the shelf across the project. It looks for missed opportunities, shared assumptions and tests worth trying. On large boards it gets a condensed view with a coverage count. If your project has a registered research coordinator, the reviewer can also see its read-only summary of experiments, independent checks and earlier rejections.

The latest report goes directly to **Updates**. Expand it to read the recommendations or open the review thread. The last three reports are in **Rules**. A recommendation leaves your decisions, assignments and shelved ideas in place.

To repeat the review after 10, 25 or 50 new results, choose an interval in **Rules**. Each review uses a model turn. Choose **Off** to stop future automatic reviews. Automatic reviews start off.

## How hard was it tried

Open a tile to see the approaches agents tried and the number of attempts for each. T3 Code counts the attempts, threads and models involved and tracks whether a different model checked the result.

Only a test or a cited source can rule out an idea or close an approach. If an agent asks to stop before trying a named approach three times, you may be asked to **Push harder** or **Let it stop**. An idea that was never tried stays on the shelf as **Never tested**.

## The shelf

**Shelf** collects ideas that ended, why they stopped, what they left behind and what might make them worth trying again. Search the loaded ideas or filter by outcome. Open an idea and press **Reopen** to put it back on the board.

Use **Shelve** on an active idea to move it to the shelf and clear its open questions. Later evidence can be attached while your hold stays in place. Use **Reopen** to release it. Unfinished tasks for that idea leave **Needs you** until you reopen it. If a test or a source rules out an idea, its earlier requests also wait on the shelf until you reopen it. You’ll still see new follow-up questions and requests about a win.

When an idea ends, the threads that worked on it are settled. A thread that still works on another idea stays, and so do the goal’s lead and deputy.

## Import old threads

Drag a thread from the sidebar onto the board, or select several and drag them together. They collect in a tray at the top. **Start import** opens a new thread in the project with the request filled in. Pick the model and send.

The agent reads each thread and its sub-threads and records what it finds, one idea at a time, so the board fills while it works. Imported ideas are marked as such when you open them. The importing agent describes the approaches and attempts. T3 Code checks which threads and models worked on the idea and excludes the importing thread.

- Each idea is filed under the goal it worked toward. If the board has no such goal, the agent adds it from what you wrote in the old threads. The goal's lead is the top-level thread that ran the old work, not the thread that did the import.
- Where old work stopped on a call only you can make, the agent files that question so you can answer it from the board.
- Old stops are not turned into questions for you. They go to the shelf, as killed only where the thread ran a test or cited a source.
- An idea that is already on the board from live work is never overwritten by an import.
- Only threads on the same computer as the board can be dropped.

## Computer and cloud

Expand **Machines** in the goal panel for CPU, memory and disk usage on the host. You can also check what each rented machine is for, its hourly cost, what it has cost so far and when its shutdown timer ends.

T3 Code checks the host’s AWS command line for running machines. It flags machines that are missing from AWS, still running after being marked stopped or running without a record on this board.

It reads one region, the one the AWS command line is set to, and never starts or stops a machine. **Mark stopped** only changes the record. Without the AWS command line, the panel shows what agents recorded and says it was not checked.

## Rules

**Rules** shows each goal with the standing rules agents are given, the stages its ideas go through and a link to its lead thread, and the small choices agents made for you in the last day. **Turn off Discovery** hides the board tools from agents and keeps everything on the board.

## Good to know

- The board is in the web and desktop apps. The mobile apps do not show it yet.
