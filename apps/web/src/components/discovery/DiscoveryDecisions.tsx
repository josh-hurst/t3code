import type {
  DiscoveryBoard,
  DiscoveryDecision,
  DiscoveryErrand,
  DiscoveryIdea,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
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
  started,
  reviewing,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly decision: DiscoveryDecision;
  readonly started: ReadonlyArray<DiscoveryIdea>;
  readonly reviewing: boolean;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const answer = useAtomCommand(discoveryEnvironment.answerDecision);
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [sending, setSending] = useState(false);
  const [originalAt, setOriginalAt] = useState<string | null>(null);
  const showOriginal = originalAt === decision.askedAt;
  const [mode, setMode] = useState<"answer" | "chat" | { closeAt: string } | null>(null);
  const closing = typeof mode === "object" && mode?.closeAt === decision.askedAt;
  const latest = board.ideas.find((idea) => idea.id === decision.ideaId)?.headline;
  const talk = board.talk.filter((line) => line.decisionId === decision.id);
  const leadsTo =
    decision.leadsTo?.length === decision.options.length ? decision.leadsTo : undefined;
  const blocked = !canOperate || sending;
  const choose = async (choice: { option: number; expectedOption: string } | "handled") => {
    setSending(true);
    await answer({
      environmentId,
      input: {
        projectId: board.projectId,
        decisionId: decision.id,
        expectedAskedAt: decision.askedAt,
        ...(choice === "handled" ? { handled: true } : choice),
      },
    });
    setSending(false);
  };
  const optionButton = (option: string, index: number) => (
    <Button
      size="sm-multiline"
      className="max-w-full"
      variant={index === 0 && !reviewing ? "default" : "outline"}
      disabled={blocked || closing}
      onClick={() => void choose({ option: index, expectedOption: option })}
    >
      <span className="min-w-0 text-left wrap-anywhere">{option}</span>
    </Button>
  );
  const options = (
    <>
      {decision.detail === undefined ? null : (
        <details className="mt-1 text-xs text-muted-foreground">
          <summary className="cursor-pointer py-0.5 hover:text-foreground">
            <T>Background</T>
          </summary>
          <p className="m-0 mt-1 leading-relaxed">{decision.detail}</p>
        </details>
      )}
      {leadsTo === undefined ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {decision.options.map((option, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the index is what the answer sends
            <span key={index} className="min-w-0 max-w-full">
              {optionButton(option, index)}
            </span>
          ))}
        </div>
      ) : (
        <ul className="m-0 mt-2.5 grid list-none grid-cols-1 items-baseline gap-x-3 gap-y-1 p-0 @md/discovery:grid-cols-[fit-content(15rem)_minmax(0,1fr)] @md/discovery:gap-y-2">
          {decision.options.map((option, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the index is what the answer sends
            <li key={index} className="contents">
              <span className="flex min-w-0 max-w-full pt-1.5 first:pt-0 @md/discovery:pt-0">
                {optionButton(option, index)}
              </span>
              <span className="min-w-0 text-xs text-muted-foreground">
                {index === 0 && !reviewing ? (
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
    </>
  );
  const handled =
    board.answered !== undefined && !decision.heldStop && !closing ? (
      <Button
        size="xs"
        variant={reviewing ? "outline" : "ghost"}
        disabled={blocked}
        onClick={() => setMode({ closeAt: decision.askedAt })}
      >
        <T>Already handled</T>
      </Button>
    ) : null;
  return (
    <div>
      <h3 className="m-0 text-sm leading-snug font-semibold">{decision.question}</h3>
      {decision.laterChoice || started.length ? (
        <div className="mt-2 rounded-md bg-warning/8 px-3 py-2 text-xs">
          <p className="m-0 font-medium text-warning-foreground">
            {decision.laterChoice ? (
              <T>A later decision on this idea</T>
            ) : (
              <T>Work started on this goal since you were asked</T>
            )}
          </p>
          {decision.laterChoice ? (
            <p className="m-0 mt-0.5">{decision.laterChoice}</p>
          ) : (
            <ul className="m-0 mt-1 max-h-24 list-disc overflow-y-auto pl-4">
              {started.map((idea) => (
                <li key={idea.id}>{idea.name}</li>
              ))}
            </ul>
          )}
        </div>
      ) : latest ? (
        <p className="m-0 mt-1 text-xs text-muted-foreground">{latest}</p>
      ) : null}
      {reviewing ? null : options}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {reviewing ? handled : null}
        <Button
          size="xs"
          variant="outline"
          disabled={blocked}
          aria-expanded={mode === "chat"}
          onClick={() => setMode(mode === "chat" ? null : "chat")}
        >
          {talk.length ? (
            gt`Messages · ${{ count: talk.length }}`
          ) : (
            <T context="button that opens a chat with the lead agent about a question before answering it">
              Talk it through
            </T>
          )}
        </Button>
        {!reviewing || showOriginal || mode === "answer" ? (
          <Button
            size="xs"
            variant="outline"
            disabled={blocked}
            aria-expanded={mode === "answer"}
            onClick={() => setMode(mode === "answer" ? null : "answer")}
          >
            <T context="button that opens a box to type an answer none of the choices cover">
              Something else
            </T>
          </Button>
        ) : null}
        {reviewing ? (
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={showOriginal}
            onClick={() => setOriginalAt(showOriginal ? null : decision.askedAt)}
          >
            <T>Original options</T>
            <ChevronDownIcon
              aria-hidden="true"
              className={showOriginal ? "rotate-180" : undefined}
            />
          </Button>
        ) : (
          handled
        )}
      </div>
      {reviewing && showOriginal && !closing ? options : null}
      {closing ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs">
          <span className="mr-auto">
            <T>Close this question without sending another instruction?</T>
          </span>
          <Button size="xs" variant="outline" disabled={blocked} onClick={() => setMode(null)}>
            <T>Cancel</T>
          </Button>
          <Button size="xs" disabled={blocked} onClick={() => void choose("handled")}>
            <T>Close question</T>
          </Button>
        </div>
      ) : null}
      {mode === "answer" ? (
        <div className="mt-2">
          <DiscoveryReplyBox
            autoFocus
            send={async (note) => {
              const result = await answer({
                environmentId,
                input: {
                  projectId: board.projectId,
                  decisionId: decision.id,
                  expectedAskedAt: decision.askedAt,
                  note,
                },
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
      {mode === "chat" ? (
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
              autoFocus={talk.length === 0}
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
              input: {
                projectId: board.projectId,
                errandId: errand.id,
                expectedCreatedAt: errand.createdAt,
                done,
              },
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
