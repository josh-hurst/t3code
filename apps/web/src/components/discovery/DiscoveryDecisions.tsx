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
import { DiscoveryReplyBox } from "./DiscoveryReply";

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
  /** Under something that already has the row's inset, such as a move of the plan. */
  readonly inset?: boolean;
}) {
  const gt = useGT();
  const answer = useAtomCommand(discoveryEnvironment.answerDecision);
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  const idea =
    decision.ideaId === undefined
      ? undefined
      : board.ideas.find((candidate) => candidate.id === decision.ideaId);
  const choose = async (option: number) => {
    setSending(true);
    await answer({
      environmentId,
      input: { projectId: board.projectId, decisionId: decision.id, option },
    });
    setSending(false);
  };
  return (
    <div className={inset ? "mt-1" : "px-4 py-2.5"}>
      {idea === undefined || onOpenIdea === undefined ? null : (
        <div className="truncate text-xs text-muted-foreground">{idea.name}</div>
      )}
      <div className="font-semibold">{decision.question}</div>
      {decision.detail === undefined ? null : (
        <p className="mt-0.5 text-xs text-muted-foreground">{decision.detail}</p>
      )}
      {decision.ifNothing === undefined ? null : (
        <p className="mt-0.5 text-xs text-muted-foreground">
          <T>
            If you do nothing: <Var>{decision.ifNothing}</Var>
          </T>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {decision.options.map((option, index) => (
          <Button
            // oxlint-disable-next-line react/no-array-index-key -- the index is what the answer sends
            key={index}
            size="xs"
            variant={index === 0 ? "default" : "outline"}
            disabled={!canOperate || sending}
            onClick={() => void choose(index)}
          >
            {option}
          </Button>
        ))}
        {typing ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={!canOperate || sending}
            onClick={() => setTyping(true)}
          >
            <T context="button that opens a box to type an answer none of the choices cover">
              Something else
            </T>
          </Button>
        )}
        {idea === undefined || onOpenIdea === undefined ? null : (
          <Button size="xs" variant="ghost" onClick={() => onOpenIdea(idea.id)}>
            <T context="verb, opens the idea a question is about">Open</T>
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
