import type {
  DiscoveryBoard,
  DiscoveryDecision,
  DiscoveryErrand,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { DiscoveryReplyBox, DiscoveryTalkList, useDiscoveryTell } from "./DiscoveryReply";

/**
 * One question for the owner, readable without the thread behind it: what happened, what each
 * choice leads to, which one the agent recommends and why. The owner can also ask about it here,
 * and the thread's reply is shown under the question.
 */
export function DiscoveryDecisionRow({
  environmentId,
  board,
  decision,
  canOperate,
  onOpenIdea,
  inset = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly decision: DiscoveryDecision;
  readonly canOperate: boolean;
  /** Absent where the idea is already open or named beside the question. */
  readonly onOpenIdea?: (ideaId: string) => void;
  /** Inside something that already has the row's inset, such as a card. */
  readonly inset?: boolean;
}) {
  const gt = useGT();
  const answer = useAtomCommand(discoveryEnvironment.answerDecision);
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  const [chatOpened, setChatOpened] = useState(false);
  const idea =
    decision.ideaId === undefined
      ? undefined
      : board.ideas.find((candidate) => candidate.id === decision.ideaId);
  // Named only where the board has more than one goal to tell apart.
  const goal =
    board.goals.length < 2
      ? undefined
      : board.goals.find((candidate) => candidate.id === idea?.goalId);
  const talk = board.talk.filter((line) => line.decisionId === decision.id);
  // A chat that has begun stays open, so its replies are read where they were asked for.
  const chatting = chatOpened || talk.length > 0;
  const leadsTo =
    decision.leadsTo?.length === decision.options.length ? decision.leadsTo : undefined;
  const blocked = !canOperate || sending;
  const choose = async (option: number) => {
    setSending(true);
    await answer({
      environmentId,
      input: { projectId: board.projectId, decisionId: decision.id, option },
    });
    setSending(false);
  };
  const optionButton = (option: string, index: number) => (
    <Button
      size="xs"
      variant={index === 0 ? "default" : "outline"}
      disabled={blocked}
      onClick={() => void choose(index)}
    >
      {option}
    </Button>
  );
  return (
    <div className={inset ? undefined : "px-4 py-2.5"}>
      {idea === undefined || onOpenIdea === undefined ? null : (
        <div className="truncate text-xs text-muted-foreground">
          {goal === undefined ? idea.name : `${goal.name} · ${idea.name}`}
        </div>
      )}
      <div className="font-semibold">{decision.question}</div>
      {decision.detail === undefined ? null : (
        <p className="m-0 mt-1 text-xs text-muted-foreground">{decision.detail}</p>
      )}
      {leadsTo === undefined ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {decision.options.map((option, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the index is what the answer sends
            <span key={index}>{optionButton(option, index)}</span>
          ))}
        </div>
      ) : (
        <ul className="m-0 mt-2.5 grid list-none grid-cols-1 items-baseline gap-x-3 gap-y-1 p-0 @md/discovery:grid-cols-[fit-content(15rem)_minmax(0,1fr)] @md/discovery:gap-y-2">
          {decision.options.map((option, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the index is what the answer sends
            <li key={index} className="contents">
              <span className="flex pt-1.5 first:pt-0 @md/discovery:pt-0">
                {optionButton(option, index)}
              </span>
              <span className="min-w-0 text-xs text-muted-foreground">
                {index === 0 ? (
                  <b className="font-semibold text-foreground">
                    <T context="marks the choice an agent recommends">Recommended.</T>{" "}
                  </b>
                ) : null}
                {leadsTo[index]}
                {index === 0 && decision.why !== undefined ? (
                  <span className="mt-0.5 block">
                    <T>
                      Why: <Var>{decision.why}</Var>
                    </T>
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {decision.ifNothing === undefined ? null : (
        <p className="m-0 mt-2 text-xs text-muted-foreground">
          <T>
            If you do nothing: <Var>{decision.ifNothing}</Var>
          </T>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {chatting ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={blocked}
            onClick={() => setChatOpened(true)}
          >
            <T context="button that opens a chat with the lead agent about a question before answering it">
              Talk it through
            </T>
          </Button>
        )}
        {typing ? null : (
          <Button size="xs" variant="outline" disabled={blocked} onClick={() => setTyping(true)}>
            <T context="button that opens a box to type an answer none of the choices cover">
              Something else
            </T>
          </Button>
        )}
        {idea === undefined || onOpenIdea === undefined ? null : (
          <Button size="xs" variant="ghost" onClick={() => onOpenIdea(idea.id)}>
            <T context="button: opens the idea a question is about">Open the idea</T>
          </Button>
        )}
      </div>
      {typing ? (
        <div className="mt-2">
          <DiscoveryReplyBox
            autoFocus
            send={async (note) => {
              const result = await answer({
                environmentId,
                input: { projectId: board.projectId, decisionId: decision.id, note },
              });
              return result._tag === "Success" ? null : "";
            }}
            canOperate={canOperate && !sending}
            inline
            placeholder={gt`Answer in your own words`}
            label={gt`Your own answer to this question`}
            sendLabel={<T context="verb, sends a typed reply">Send</T>}
            sentLabel={<T context="a typed reply was sent">Sent.</T>}
          />
        </div>
      ) : null}
      {chatting ? (
        <div className="mt-2.5 rounded-lg border bg-background/60 px-3 py-2.5">
          <h4 className="m-0 text-xs font-semibold text-foreground">
            <T>Talk it through with the lead</T>
          </h4>
          <p className="m-0 mt-0.5 mb-2 text-xs text-muted-foreground">
            <T>
              A side chat with the lead's context. It does not answer the question or start any
              work.
            </T>
          </p>
          <DiscoveryTalkList environmentId={environmentId} lines={talk} />
          <div className={talk.length === 0 ? undefined : "mt-2.5"}>
            <DiscoveryReplyBox
              autoFocus={chatOpened && talk.length === 0}
              send={(text) => tell({ decisionId: decision.id }, text)}
              canOperate={canOperate && !sending}
              inline
              placeholder={gt`Ask about these options`}
              label={gt`Your message about this question`}
              sendLabel={<T context="verb, sends a typed reply">Send</T>}
              sentLabel={<T>Sent. The reply appears above.</T>}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DiscoveryErrandRow({
  environmentId,
  board,
  errand,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly errand: DiscoveryErrand;
  readonly canOperate: boolean;
}) {
  const setErrand = useAtomCommand(discoveryEnvironment.setErrand);
  return (
    <label className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-2 px-4 py-1.5">
      <span className="flex h-5 items-center">
        <Checkbox
          checked={errand.done}
          disabled={!canOperate}
          onCheckedChange={(done) =>
            void setErrand({
              environmentId,
              input: { projectId: board.projectId, errandId: errand.id, done },
            })
          }
        />
      </span>
      <span className={errand.done ? "min-w-0 text-muted-foreground line-through" : "min-w-0"}>
        {errand.text}
        {errand.note === undefined ? null : (
          <span className="block text-xs text-muted-foreground">{errand.note}</span>
        )}
      </span>
    </label>
  );
}
