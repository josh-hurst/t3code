import { formatModelSlugName } from "@t3tools/shared/model";
import type { ThreadGroupRow } from "@t3tools/client-runtime/state/thread-groups";
import { useAtomValue } from "@effect/atom-react";
import * as Dialog from "../../components/ui/Dialog";
import type { ThreadRowProviderInstance } from "./thread-provider-instance";
import {
  THREAD_LIST_V2_FOLDER_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
  THREAD_LIST_V2_ROW_DIVIDERS,
  THREAD_LIST_V2_SIDEBAR_FOLDER_ROW_CONTENT_CLASS_NAME,
  selectedThreadRowColors,
  getThreadListV2NewBranchMenuTitle,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance";
import { RowPressable } from "../../components/ui/RowPressable";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { flattenThemeColor, isDarkThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { groupedListInsets } from "../../components/ui/listMetrics";

const GROUP_CARD_INSET = groupedListInsets(false).paddingHorizontal;
import { CustomSnoozeSheet } from "./CustomSnoozeSheet";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import { staleThreadRowEnvironmentIdsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import type { ThreadMoveDestination } from "./threadOrder";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { EnvironmentThreadSearchMatch } from "@t3tools/client-runtime/state/thread-search";
import {
  formatWorkingDurationLabel,
  resolveThreadWorkingStartedAt,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import {
  THREAD_SET_ASIDE_UNTIL,
  threadCardHasOpenAsk,
  type EnvironmentId,
  type EnvironmentMachineKind,
} from "@t3tools/contracts";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import {
  canSnooze,
  threadAskUnread,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import { nonMainlineBranchName } from "@t3tools/shared/git";
import {
  threadCardQuestionLabel,
  threadLaterLead,
  threadSettlePostponeLabel,
  threadRowLineText,
  threadWorkingLine,
} from "@t3tools/client-runtime/state/thread-zones";
import { shouldRecedeThreadListRow } from "@t3tools/client-runtime/state/thread-status";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type { MenuAction } from "@react-native-menu/menu";
import { StackActions, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages, plural, part, type Msg } from "gt-react-native";
import {
  Fragment,
  memo,
  useCallback,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  Text as RNText,
  useWindowDimensions,
  View,
  type TextLayoutEvent,
} from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Menu } from "../../components/ui/Menu";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type {
  ProjectFolderDot,
  ThreadListV2ProjectFolderListItem,
  ThreadListV2ProjectFolderMoreListItem,
  ThreadListV2Variant,
} from "@t3tools/client-runtime/state/thread-list";
import type { HomeProjectScope } from "../home/homeThreadList";
import {
  ProviderIcon,
  ProviderInstanceIcon,
  providerInstanceNameLabel,
} from "../../components/ProviderIcon";
import { useNowAfter } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { copyThreadReference } from "../../lib/copyThreadReference";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  pendingDraftBranchNeedsRefs,
  resolvePendingDraftBranch,
} from "../../state/pending-new-tasks-model";
import { useBranches } from "../../state/queries";
import { useNewTaskProjectDefaults } from "./use-new-task-project-defaults";
import {
  presentThreadLinkedPullRequests,
  resolveThreadPrBadgeAction,
  type ThreadPrPresentation,
} from "../../state/thread-pr-presentation";
import { useThreadPr } from "../../state/use-thread-pr";
import { useSwipeRowDormant } from "../home/swipe-row-activation";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import { useCanMoveThreadWorkspace } from "./useThreadWorkspace";
import { canTurnThreadIntoProject, turnThreadIntoProject } from "./turnThreadIntoProject";
import { threadCanArchive } from "../home/threadArchive";
import { threadCanStartHandoff } from "@t3tools/client-runtime/state/peerLinks";
import {
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
  threadListV2ShowMoreAccessibilityLabel,
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
  threadHasUnseenCompletion,
  threadListV2LaterMenuActions,
  resolveThreadListV2RowStatus,
  resolveThreadListV2Status,
  resolveThreadListV2ProviderStack,
  resolveThreadListV2SwipeActions,
  layoutThreadListV2RowMenuActions,
  threadListV2RowAccessibilityLabel,
  type ThreadListV2Status,
} from "./threadListV2";
import { QueuedMessageIcon } from "./queued-message-icon";
import { shouldFadeThreadRow } from "./thread-row-emphasis";
import { ThreadSearchMatchExcerpt } from "./thread-search-match";
import {
  ThreadHostPressureIcon,
  showThreadHostPressureNote,
  useThreadHostPressureNote,
} from "./ThreadHostPressureIcon";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import {
  resolveSidebarRowLines,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@t3tools/client-runtime/thread-row-layout";

interface StatusLabel {
  // Null when the icon and timer carry the status on their own.
  readonly label: string | Msg | null;
  readonly icon: AppSymbolName;
  readonly className: string;
  readonly iconTintClassName: string;
  // Washed over the row's surface; null leaves the row untinted.
  readonly tint: string | null;
}
const STATUS_TINT = {
  warning: "#f59e0b",
  indigo: "#6366f1",
  fuchsia: "#d946ef",
  danger: "#ef4444",
  emerald: "#10b981",
} as const;
const STATUS_LABEL_BY_STATUS: Partial<Record<ThreadListV2Status, StatusLabel>> = {
  connecting: {
    label: msg({ context: "connection status" })`Connecting`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
    tint: null,
  },
  reconnecting: {
    label: msg({ context: "connection status" })`Reconnecting`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
    tint: null,
  },
  offline: {
    label: msg({ context: "connection status" })`Offline`,
    icon: "wifi.slash",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
    tint: null,
  },
  approval: {
    label: msg({ context: "thread status, waiting for approval" })`Approval`,
    icon: "exclamationmark.shield",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
    tint: STATUS_TINT.warning,
  },
  input: {
    label: msg({ context: "thread status, waiting for user input" })`Input`,
    icon: "questionmark.bubble",
    className: "text-adaptive-indigo-600-300",
    iconTintClassName: "accent-adaptive-indigo-600-300",
    tint: STATUS_TINT.indigo,
  },
  request: {
    label: msg({ context: "thread status, a guest request is waiting" })`Request`,
    icon: "person.crop.circle",
    className: "text-adaptive-fuchsia-600-300",
    iconTintClassName: "accent-adaptive-fuchsia-600-300",
    tint: STATUS_TINT.fuchsia,
  },
  preparing: {
    label: msg({ context: "thread status, its workspace is being set up" })`Setting up`,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
    tint: null,
  },
  working: {
    label: msg({ context: "thread status" })`Working`,
    icon: "circle.dashed",
    className: "text-adaptive-sky-600-400",
    iconTintClassName: "accent-adaptive-sky-600-400",
    tint: null,
  },
  waiting: {
    label: msg({ context: "thread status" })`Waiting`,
    icon: "circle.dashed.inset.filled",
    className: "text-foreground-muted",
    iconTintClassName: "accent-foreground-muted",
    tint: null,
  },
  failed: {
    label: msg({ context: "thread status" })`Failed`,
    icon: "exclamationmark.circle",
    className: "text-danger-foreground",
    iconTintClassName: "accent-danger-foreground",
    tint: STATUS_TINT.danger,
  },
  limited: {
    label: msg({ context: "thread status, usage limit reached" })`Limited`,
    icon: "exclamationmark.circle",
    className: "text-warning-foreground",
    iconTintClassName: "accent-warning-foreground",
    tint: STATUS_TINT.warning,
  },
};
/** A row whose environment is checking in, so its content can be out of date. */
const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;
const DONE_STATUS_LABEL: StatusLabel = {
  label: msg({ context: "thread status, turn finished" })`Done`,
  icon: "checkmark.circle",
  className: "text-adaptive-emerald-700-300",
  iconTintClassName: "accent-adaptive-emerald-700-300",
  tint: STATUS_TINT.emerald,
};
// A quiet thread inside its last hour before it settles on its own; the list sets its label.
const SETTLING_STATUS_LOOK: Omit<StatusLabel, "label"> = {
  icon: "clock",
  className: "text-foreground-muted",
  iconTintClassName: "accent-foreground-muted",
  tint: null,
};
// A History thread the server settled on its own, not the owner.
const AUTO_SETTLED_STATUS_LABEL: StatusLabel = {
  label: msg({ context: "thread status, settled on its own" })`Auto settled`,
  icon: "timer",
  className: "text-foreground-muted",
  iconTintClassName: "accent-foreground-muted",
  tint: null,
};
// A seen thread that its card's open question keeps in Needs you.
const QUESTION_STATUS_LABEL: StatusLabel = {
  label: msg({ context: "thread status, the card asks you something" })`Question`,
  icon: "questionmark.bubble",
  className: "text-adaptive-indigo-600-300",
  iconTintClassName: "accent-adaptive-indigo-600-300",
  tint: STATUS_TINT.indigo,
};

// DM Sans has no tabular figures, so a ticking timer in it reflows the row every second.
const TABULAR_DURATION_STYLE = {
  fontFamily: Platform.OS === "ios" ? "System" : "sans-serif",
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
} as const;

function ThreadListV2Duration(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly leadingSpace: boolean;
}) {
  const messages = useMessages();
  const startedAtMs = Date.parse(props.startedAt ?? "");
  const active = Number.isFinite(startedAtMs);
  const shownMs = useVisibleSecondClock(active, (nowMs) =>
    active ? workingDurationShownMs(toServerClock(props.environmentId, nowMs) - startedAtMs) : 0,
  );
  if (!active) return null;
  return (
    <>
      {props.leadingSpace ? " " : null}
      <RNText style={TABULAR_DURATION_STYLE}>
        {formatWorkingDurationLabel(shownMs, messages)}
      </RNText>
    </>
  );
}

/** A row's summary line, led by its status: an icon, the status word, then the text. */
function ThreadRowStatusLine(props: {
  readonly lead: {
    readonly icon: AppSymbolName | null;
    readonly iconTintClassName: string;
    readonly className: string;
    readonly label: ReactNode;
    readonly onPress?: () => void;
    readonly accessibilityLabel?: string;
  } | null;
  readonly text: string | null;
  readonly textClassName: string;
  readonly numberOfLines: number;
  readonly lineHeight: number;
}) {
  const lead = props.lead;
  return (
    <View className="flex-row items-start gap-1">
      {lead?.icon ? (
        <Pressable
          disabled={lead.onPress === undefined}
          accessibilityRole={lead.onPress ? "button" : undefined}
          accessibilityLabel={lead.accessibilityLabel}
          hitSlop={8}
          onPress={lead.onPress}
          onLongPress={lead.onPress ? () => undefined : undefined}
          className="justify-center"
          style={{ height: props.lineHeight }}
        >
          <SymbolView
            name={lead.icon}
            size={Math.round(props.lineHeight * 0.68)}
            tintColorClassName={lead.iconTintClassName}
            type="monochrome"
            weight="semibold"
          />
        </Pressable>
      ) : null}
      <Text
        className={cn("min-w-0 flex-1 text-sm", props.textClassName)}
        numberOfLines={props.numberOfLines}
      >
        {lead ? (
          <Text className={cn("font-t3-semibold", lead.className)} onPress={lead.onPress}>
            {lead.label}
          </Text>
        ) : null}
        {lead && props.text ? " · " : null}
        {props.text}
      </Text>
    </View>
  );
}

/** The status a row with `status` shows, or undefined when it shows none. */
export function threadRowStatusLabel(
  status: ThreadListV2Status,
  options: { readonly goalActive: boolean; readonly unread: boolean },
): StatusLabel | undefined {
  const label = STATUS_LABEL_BY_STATUS[status];
  if (label && status === "working" && options.goalActive) {
    return { ...label, label: msg({ context: "thread status, working toward a goal" })`Goal` };
  }
  return label ?? (options.unread ? DONE_STATUS_LABEL : undefined);
}

export type ThreadRowStatusValue =
  | { readonly kind: "woke"; readonly onDismiss: () => void }
  | {
      readonly kind: "run";
      readonly label: StatusLabel;
      /** When the timer after the label started, or null for no timer. */
      readonly timerStartedAt: string | null;
    };

/** A thread row's run status, shared by the thread list and the Thread rows preview. */
export function ThreadRowStatus(props: {
  readonly environmentId: EnvironmentId;
  readonly selected: boolean;
  readonly value: ThreadRowStatusValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const { selected, value } = props;
  if (value.kind === "woke") {
    return (
      <Pressable
        className="-m-2.5 flex-row items-center gap-1 p-2.5"
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss Woke notification`}
        onPress={value.onDismiss}
        onLongPress={() => undefined}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="alarm"
          size={13}
          tintColorClassName={
            selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
          }
          type="monochrome"
          weight="semibold"
        />
        <Text
          className={cn(
            "text-xs font-t3-bold",
            selected ? selectedThreadRowColors.foregroundClassName : "text-warning-foreground",
          )}
        >
          {gt({ context: "thread came back from snooze" })`Woke`}
        </Text>
      </Pressable>
    );
  }
  const { label } = value;
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name={label.icon}
        size={13}
        tintColorClassName={
          selected ? selectedThreadRowColors.iconTintClassName : label.iconTintClassName
        }
        type="monochrome"
        weight="semibold"
      />
      <Text
        className={cn(
          "text-xs font-t3-bold",
          selected ? selectedThreadRowColors.foregroundClassName : label.className,
        )}
      >
        {label.label === null ? null : m(label.label)}
        {value.timerStartedAt === null ? null : (
          <ThreadListV2Duration
            environmentId={props.environmentId}
            startedAt={value.timerStartedAt}
            leadingSpace={label.label !== null}
          />
        )}
      </Text>
    </View>
  );
}

/** A menu action as a table holds it: its `title` is a `msg()` message until the menu opens. */
type UnresolvedMenuAction = Omit<MenuAction, "title"> & { readonly title: string | Msg };

const CARD_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "settle", title: msg({ context: "verb, thread action" })`Settle`, image: "checkmark" },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SLIM_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "unsettle",
    title: msg({ context: "verb, thread action" })`Un-settle`,
    image: "arrow.uturn.backward",
  },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const SNOOZED_MENU_ACTIONS: UnresolvedMenuAction[] = [
  { id: "unsnooze", title: msg("Wake thread"), image: "clock" },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const LEGACY_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "archive",
    title: msg({ context: "verb, thread action" })`Archive`,
    image: "archivebox",
  },
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

function ThreadListV2Section(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
  readonly tone?: "default" | "snoozed";
  readonly spacedAbove?: boolean;
  readonly disclosure?: {
    readonly expanded: boolean;
    readonly disabled?: boolean;
    readonly onToggle: () => void;
    readonly accessibilityLabel: string;
    readonly accessibilityHint: string;
  };
  readonly action?: {
    readonly label: string;
    readonly accessibilityLabel: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  };
}) {
  const snoozed = props.tone === "snoozed";
  const sidebarPane = props.pane === "sidebar";
  // A full-width list labels each card like a grouped list: small caps over the card, in line
  // with the rows' text. The sidebar keeps its quiet label and rule.
  const heading = !sidebarPane;
  const className = cn(
    "flex-row items-center gap-1.5",
    "mb-1.5",
    props.spacedAbove ? "mt-8" : heading ? "mt-5" : "mt-4",
    props.pane === "sidebar" ? "px-3" : "px-9",
  );
  const content = (
    <>
      <Text
        className={cn(
          heading
            ? "text-xs uppercase text-foreground-muted"
            : "text-xs font-t3-medium text-drawer-foreground-muted",
        )}
      >
        {props.label}
      </Text>
      {props.disclosure ? (
        <SymbolView
          name="chevron.down"
          size={10}
          tintColorClassName={
            sidebarPane
              ? "accent-drawer-foreground-muted"
              : snoozed
                ? "accent-icon-muted"
                : "accent-foreground-muted"
          }
          type="monochrome"
          weight={heading ? "medium" : undefined}
          style={{ transform: [{ rotate: props.disclosure.expanded ? "180deg" : "0deg" }] }}
        />
      ) : null}
      {heading ? (
        <View className="flex-1" />
      ) : (
        <View className={cn("h-px flex-1", snoozed ? "bg-primary/20" : "bg-drawer-border")} />
      )}
    </>
  );

  const disclosure = props.disclosure;
  const toggle = (className: string) =>
    disclosure ? (
      <Pressable
        accessibilityHint={disclosure.accessibilityHint}
        accessibilityLabel={disclosure.accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled: disclosure.disabled, expanded: disclosure.expanded }}
        className={className}
        disabled={disclosure.disabled}
        onPress={disclosure.onToggle}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        {content}
      </Pressable>
    ) : null;

  if (props.action) {
    const action = props.action;
    return (
      <View className={className}>
        {/* The label still folds the section; the action sits beside it. */}
        {toggle("min-w-0 flex-1 flex-row items-center gap-2.5") ?? content}
        <Pressable
          accessibilityLabel={action.accessibilityLabel}
          accessibilityRole="button"
          accessibilityState={{ disabled: action.disabled }}
          disabled={action.disabled}
          hitSlop={8}
          onPress={action.onPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <Text
            className={
              sidebarPane
                ? "text-xs font-t3-medium text-drawer-foreground-muted"
                : "text-sm text-primary-text"
            }
          >
            {action.label}
          </Text>
        </Pressable>
      </View>
    );
  }

  return toggle(className) ?? <View className={className}>{content}</View>;
}

const ThreadListV2SectionDivider = memo(function ThreadListV2SectionDivider(props: {
  readonly label: string;
  readonly pane?: "screen" | "sidebar";
}) {
  return <ThreadListV2Section {...props} />;
});

type ThreadListV2ShelfHeaderProps = {
  /** Replaces the shelf's own name, such as "Later" for the snoozed shelf. */
  readonly label?: string;
  /** A trailing action beside the fold, such as History's "All". */
  readonly action?: {
    readonly label: string;
    readonly accessibilityLabel: string;
    readonly onPress: () => void;
  };
  readonly count: number;
  readonly disabled?: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly pane?: "screen" | "sidebar";
  readonly spacedAbove?: boolean;
};

const TRIAGE_MENU_ACTION_IDS = new Set(["select", "settle", "snooze", "unsettle", "unsnooze"]);

const SHELF_COPY = {
  working: {
    label: msg({ context: "thread list section" })`Working`,
    count: ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} working thread`,
          other: part`${{ count }} working threads`,
        },
      )}`,
    collapse: msg("Collapses the working threads."),
    expand: msg("Expands the working threads."),
  },
  snoozed: {
    label: msg({ context: "thread list section" })`Snoozed`,
    count: ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} snoozed thread`,
          other: part`${{ count }} snoozed threads`,
        },
      )}`,
    collapse: msg("Collapses the snoozed threads."),
    expand: msg("Expands the snoozed threads."),
  },
  settled: {
    label: msg({ context: "thread list section" })`Settled`,
    count: ({ count }: { count: number }) =>
      msg`${plural(
        { count },
        {
          one: part`${{ count }} settled thread`,
          other: part`${{ count }} settled threads`,
        },
      )}`,
    collapse: msg("Collapses the settled threads."),
    expand: msg("Expands the settled threads."),
  },
} as const;

function ThreadListV2ShelfHeader(
  props: ThreadListV2ShelfHeaderProps & { readonly kind: keyof typeof SHELF_COPY },
) {
  const gt = useGT();
  const m = useMessages();
  const copy = SHELF_COPY[props.kind];
  const label = props.label ?? m(copy.label);
  return (
    <ThreadListV2Section
      label={props.expanded ? label : gt`${{ label }} (${{ count: props.count }})`}
      pane={props.pane}
      tone={props.kind === "snoozed" ? "snoozed" : "default"}
      spacedAbove={props.spacedAbove}
      disclosure={{
        expanded: props.expanded,
        disabled: props.disabled,
        onToggle: props.onToggle,
        accessibilityLabel: m(copy.count({ count: props.count })),
        accessibilityHint: m(props.expanded ? copy.collapse : copy.expand),
      }}
      {...(props.action === undefined
        ? {}
        : { action: { ...props.action, disabled: props.disabled } })}
    />
  );
}

export const ThreadListV2WorkingShelfHeader = memo(function ThreadListV2WorkingShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="working" />;
});

export const ThreadListV2SnoozedShelfHeader = memo(function ThreadListV2SnoozedShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="snoozed" />;
});

/** History's "All": every topic across threads, on its own screen. */
export const historyAllAction = (onPress: () => void) => ({
  label: "All",
  accessibilityLabel: "Open History, every topic across threads",
  onPress,
});

export const ThreadListV2SettledShelfHeader = memo(function ThreadListV2SettledShelfHeader(
  props: ThreadListV2ShelfHeaderProps,
) {
  return <ThreadListV2ShelfHeader {...props} kind="settled" />;
});

/** A section that does not fold, such as Needs you, with an optional Clear. */
export const ThreadListV2SectionHeader = memo(function ThreadListV2SectionHeader(props: {
  readonly title: string;
  readonly count: number;
  readonly disabled?: boolean;
  readonly onClear?: () => void;
  readonly pane?: "screen" | "sidebar";
}) {
  const gt = useGT();
  const onClear = props.onClear;
  const label = props.title === "By meaning" ? gt`By meaning` : props.title;
  return (
    <ThreadListV2Section
      label={label}
      pane={props.pane}
      {...(onClear === undefined
        ? {}
        : {
            action: {
              label: "Clear",
              accessibilityLabel: `Clear ${label}, settling its threads except the open one`,
              disabled: props.disabled,
              onPress: onClear,
            },
          })}
    />
  );
});

export const ThreadListV2TrailMoreRow = memo(function ThreadListV2TrailMoreRow(props: {
  readonly label: string;
  readonly expanded: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
  readonly pane?: "screen" | "sidebar";
}) {
  const sidebarPane = props.pane === "sidebar";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled, expanded: props.expanded }}
      disabled={props.disabled}
      onPress={props.onToggle}
      className={cn("flex-row items-center gap-2 py-2.5", sidebarPane ? "px-3" : "px-9")}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name="chevron.down"
        size={10}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
        style={{ transform: [{ rotate: props.expanded ? "180deg" : "0deg" }] }}
      />
      <Text
        className={cn(
          "text-sm",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
        )}
      >
        {props.label}
      </Text>
    </Pressable>
  );
});

export const ThreadListV2SettledAwayRow = memo(function ThreadListV2SettledAwayRow(props: {
  readonly titles: ReadonlyArray<string>;
  readonly disabled?: boolean;
  readonly onShow: () => void;
  readonly onUndo: () => void;
  readonly pane?: "screen" | "sidebar";
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const count = props.titles.length;
  const label =
    count === 1
      ? gt`Settled “${{ title: props.titles[0]! }}” while you were away`
      : gt`${plural(
          { count },
          {
            one: part`Settled ${{ count }} while you were away`,
            other: part`Settled ${{ count }} while you were away`,
          },
        )}`;
  return (
    <View className={cn("flex-row items-center gap-2 py-2.5", sidebarPane ? "px-3" : "px-9")}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.titles.length === 1 ? label : [label, ...props.titles].join(", ")}
        accessibilityHint={gt`Show in History`}
        disabled={props.disabled}
        onPress={props.onShow}
        className="min-w-0 flex-1 flex-row items-center gap-2"
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="checkmark.circle"
          size={12}
          tintColorClassName={
            sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
          }
          type="monochrome"
        />
        <Text
          numberOfLines={1}
          className={cn(
            "flex-1 text-sm",
            sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
          )}
        >
          {label}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={props.disabled}
        onPress={props.onUndo}
        hitSlop={8}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Text
          className={cn(
            "text-sm font-medium",
            sidebarPane ? "text-drawer-foreground" : "text-foreground",
          )}
        >
          {gt`Undo`}
        </Text>
      </Pressable>
    </View>
  );
});

const FOLDER_DOT_CLASS_NAME: Record<ProjectFolderDot, string> = {
  attention: "bg-warning-foreground",
  failed: "bg-danger-foreground",
  unread: "bg-adaptive-emerald-600-400",
  working: "bg-adaptive-sky-600-400",
};

const ThreadListV2ProjectFolderHeader = memo(function ThreadListV2ProjectFolderHeader(props: {
  readonly scope: HomeProjectScope;
  readonly collapsed: boolean;
  readonly hiddenCount: number;
  readonly dot: ProjectFolderDot | null;
  readonly disabled?: boolean;
  readonly pane?: "screen" | "sidebar";
  readonly onToggle: (folderKey: string) => void;
  readonly targetProject?: EnvironmentProject | undefined;
  readonly onNewThreadInProject?: ((project: EnvironmentProject) => void) | undefined;
}) {
  const gt = useGT();
  const { scope, targetProject, onNewThreadInProject } = props;
  const project = scope.representative;
  const sidebarPane = props.pane === "sidebar";
  const mutedText = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  const mutedTint = sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted";
  const folderLabel =
    props.dot === "attention"
      ? gt`${{ project: scope.title }}, needs you`
      : props.dot === "failed"
        ? gt`${{ project: scope.title }}, failed`
        : props.dot === "unread"
          ? gt`${{ project: scope.title }}, done`
          : props.dot === "working"
            ? gt`${{ project: scope.title }}, working`
            : scope.title;
  return (
    <View className={cn("mt-2 flex-row items-center", sidebarPane ? "pl-3 pr-1" : "pl-5 pr-3")}>
      <Pressable
        accessibilityLabel={folderLabel}
        accessibilityRole="button"
        accessibilityState={{ disabled: props.disabled, expanded: !props.collapsed }}
        className="min-h-10 flex-1 flex-row items-center gap-2 pr-2"
        disabled={props.disabled}
        onPress={() => props.onToggle(scope.key)}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <ProjectFavicon
          environmentId={project.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          size={20}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
          fallbackProjects={groupIconFallbacks(scope.projects, project)}
        />
        <Text
          className={cn(
            "min-w-0 flex-1 text-base font-t3-medium",
            sidebarPane ? "text-drawer-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {scope.title}
        </Text>
        {props.dot ? (
          <View className={cn("h-1.5 w-1.5 rounded-full", FOLDER_DOT_CLASS_NAME[props.dot])} />
        ) : null}
        {props.collapsed && props.hiddenCount > 0 ? (
          <Text className={cn("shrink-0 text-xs tabular-nums", mutedText)}>
            {props.hiddenCount}
          </Text>
        ) : null}
      </Pressable>
      {targetProject && onNewThreadInProject ? (
        <Pressable
          accessibilityLabel={gt`New thread in ${{ project: scope.title }}`}
          accessibilityRole="button"
          className="h-10 w-8 items-center justify-center"
          onPress={() => onNewThreadInProject(targetProject)}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          <SymbolView name="plus" size={14} tintColorClassName={mutedTint} type="monochrome" />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no"
        className="h-10 w-7 items-center justify-center"
        disabled={props.disabled}
        onPress={() => props.onToggle(scope.key)}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView
          name="chevron.down"
          size={12}
          tintColorClassName={mutedTint}
          type="monochrome"
          style={{ transform: [{ rotate: props.collapsed ? "-90deg" : "0deg" }] }}
        />
      </Pressable>
    </View>
  );
});

const ThreadListV2ProjectFolderMoreRow = memo(function ThreadListV2ProjectFolderMoreRow(props: {
  readonly folderKey: string;
  readonly hiddenCount: number;
  readonly pane?: "screen" | "sidebar";
  readonly onPress: (folderKey: string) => void;
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const count = props.hiddenCount;
  const label =
    count > 0
      ? gt`${plural({ count }, { one: part`Show ${{ count }} more`, other: part`Show ${{ count }} more` })}`
      : gt`Show less`;
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => props.onPress(props.folderKey)}
      className={cn(
        "min-h-9 flex-row items-center gap-2",
        sidebarPane ? "pl-[38px] pr-3" : "pl-[45px] pr-5",
      )}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name="chevron.down"
        size={13}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
        style={{ transform: [{ rotate: count === 0 ? "180deg" : "0deg" }] }}
      />
      <Text
        className={cn(
          "text-sm",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
});

export function renderThreadListV2ProjectFolderRow(input: {
  readonly item: ThreadListV2ProjectFolderListItem | ThreadListV2ProjectFolderMoreListItem;
  readonly scopeByKey: ReadonlyMap<string, HomeProjectScope>;
  readonly resolveNewThreadProject: (scope: HomeProjectScope) => EnvironmentProject | undefined;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
  readonly onToggle: (folderKey: string) => void;
  readonly onToggleShowAll: (folderKey: string) => void;
  readonly pane: "screen" | "sidebar";
}) {
  if (input.item.type === "v2-project-folder-more") {
    return (
      <ThreadListV2ProjectFolderMoreRow
        folderKey={input.item.folderKey}
        hiddenCount={input.item.hiddenCount}
        onPress={input.onToggleShowAll}
        pane={input.pane}
      />
    );
  }
  const scope = input.scopeByKey.get(input.item.folderKey);
  if (scope === undefined) return null;
  const targetProject = input.resolveNewThreadProject(scope);
  return (
    <ThreadListV2ProjectFolderHeader
      scope={scope}
      collapsed={input.item.collapsed}
      hiddenCount={input.item.hiddenCount}
      dot={input.item.dot}
      disabled={input.item.disabled}
      onToggle={input.onToggle}
      targetProject={targetProject}
      onNewThreadInProject={input.onNewThreadInProject}
      pane={input.pane}
    />
  );
}

export const ThreadListV2ShowMoreRow = memo(function ThreadListV2ShowMoreRow(props: {
  readonly pane?: "screen" | "sidebar";
  readonly hiddenCount: number;
  /** Older settled threads are loading, or their last read failed. */
  readonly state?: "loading" | "failed";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const sidebarPane = props.pane === "sidebar";
  const nextPageCount = Math.min(props.hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT);
  const label =
    props.state === "loading"
      ? gt({ context: "older threads are loading" })`Loading`
      : props.state === "failed"
        ? gt`Could not load older threads. Retry`
        : gt`${plural(
            { count: nextPageCount },
            {
              one: part`Show ${{ count: nextPageCount }} more`,
              other: part`Show ${{ count: nextPageCount }} more`,
            },
          )}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.state === undefined
          ? threadListV2ShowMoreAccessibilityLabel(props.hiddenCount, messages)
          : label
      }
      disabled={props.state === "loading"}
      onPress={props.onPress}
      className={cn("flex-row items-center py-2.5", sidebarPane ? "px-3" : "px-9")}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <Text
        className={cn(
          "text-sm",
          sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
});

const PENDING_TASK_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Delete`,
    image: "trash",
    attributes: { destructive: true },
  },
];

const DRAFT_TASK_MENU_ACTIONS: UnresolvedMenuAction[] = [
  {
    id: "delete",
    title: msg({ context: "verb, thread action" })`Discard`,
    image: "trash",
    attributes: { destructive: true },
  },
];

export const ThreadListV2PendingRow = memo(function ThreadListV2PendingRow(props: {
  readonly pendingTask: PendingNewTask;
  readonly selected?: boolean;
  readonly project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly pane?: "screen" | "sidebar";
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider?: boolean;
  readonly onSelectPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingNewTask) => void;
  readonly fullSwipeWidth?: number;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
}) {
  const { pendingTask, onSelectPendingTask, onDeletePendingTask } = props;
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  const projectIconSize = titleTypography.fontSize * 1.25 * fontScale;
  const machineIconSize = metadataTypography.fontSize * fontScale;
  // Android's nonlinear system text scaling can differ from the fontScale estimate.
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  const dormant = useSwipeRowDormant(props.activationKey);
  const theme = useUniwindTheme();
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected ?? false;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);
  const gt = useGT();
  const m = useMessages();
  const isDraft = pendingTask.kind === "draft";
  const deleteLabel = isDraft
    ? gt({ context: "verb, thread action" })`Discard`
    : gt({ context: "verb, thread action" })`Delete`;
  const handleDelete = useCallback(
    () => onDeletePendingTask(pendingTask),
    [onDeletePendingTask, pendingTask],
  );
  const deleteAction = useMemo(
    () => ({
      accessibilityLabel: isDraft
        ? gt`Discard ${{ title: pendingTask.title }}`
        : gt`Delete ${{ title: pendingTask.title }}`,
      destructive: true,
      icon: "trash" as const,
      label: deleteLabel,
      onPress: handleDelete,
    }),
    [deleteLabel, gt, handleDelete, isDraft, pendingTask.title],
  );
  const projectCwd = props.project?.workspaceRoot || null;
  // Drafts only; the reads are shared per-project atoms, and queued rows skip them.
  const projectDefaults = useNewTaskProjectDefaults(isDraft ? props.project : null);
  const draftDefaults = {
    canChooseWorkspace: !projectDefaults.isScratch,
    defaultMode: projectDefaults.defaultWorkspaceMode,
    defaultModeSettled: projectDefaults.defaultWorkspaceModeSettled,
  };
  const draftBranchRefs = useBranches({
    environmentId: pendingTask.environmentId,
    cwd:
      isDraft && pendingDraftBranchNeedsRefs(pendingTask.draft, draftDefaults) ? projectCwd : null,
  });
  const branch = isDraft
    ? resolvePendingDraftBranch({
        draft: pendingTask.draft,
        defaults: draftDefaults,
        isGitRepo: draftBranchRefs.data?.isRepo ?? true,
        branches: draftBranchRefs.data?.refs ?? [],
        projectCwd,
      })
    : pendingTask.branch;

  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "delete") onDeletePendingTask(pendingTask);
    },
    [onDeletePendingTask, pendingTask],
  );

  const titleTextInset = props.project ? projectIconSize + 8 : 0;
  const rowContent = (
    <>
      <View className="flex-row items-start gap-2">
        {props.project ? (
          <View className="justify-center" style={{ height: titleLineHeight }}>
            <ProjectFavicon
              environmentId={pendingTask.environmentId}
              faviconPath={props.project.faviconPath}
              projectIcon={props.project.projectIcon}
              size={projectIconSize}
              projectTitle={props.project.title}
              workspaceRoot={props.project.workspaceRoot}
              fallbackProjects={props.projectIconFallbacks ?? []}
            />
          </View>
        ) : null}
        <Text
          className={cn(
            "flex-1 text-base font-t3-medium",
            selected
              ? selectedThreadRowColors.foregroundClassName
              : rowAppearance.foregroundClassName,
          )}
          numberOfLines={2}
          onTextLayout={
            Platform.OS === "android"
              ? ({ nativeEvent }) => {
                  const firstLine = nativeEvent.lines[0];
                  if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
                    setTitleLineHeight(firstLine.height);
                  }
                }
              : undefined
          }
        >
          {pendingTask.title}
        </Text>
        {isDraft ? (
          <View className="flex-row items-center gap-1" style={{ minHeight: titleLineHeight }}>
            <SymbolView
              name="square.and.pencil"
              size={13}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.iconTintClassName
                  : "accent-adaptive-amber-700-300"
              }
              type="monochrome"
              weight="semibold"
            />
            <Text
              className={cn(
                "text-xs font-t3-bold",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : "text-adaptive-amber-700-300",
              )}
            >
              <T>Draft</T>
            </Text>
          </View>
        ) : null}
      </View>
      {!isDraft ? (
        <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
          <Text
            className={cn(
              "text-xs",
              selected
                ? selectedThreadRowColors.foregroundClassName
                : rowAppearance.tertiaryForegroundClassName,
            )}
          >
            <T>Sends on reconnect</T>
          </Text>
        </View>
      ) : null}
      {branch || props.environmentLabel ? (
        <View className="mt-1 flex-row items-center gap-1" style={{ paddingLeft: titleTextInset }}>
          {props.environmentLabel && props.environmentMachine ? (
            <EnvironmentMachineSymbol
              kind={props.environmentMachine}
              size={machineIconSize}
              tintColorClassName={
                selected
                  ? selectedThreadRowColors.mutedIconTintClassName
                  : rowAppearance.tertiaryIconTintClassName
              }
            />
          ) : null}
          <Text
            className={cn(
              "shrink text-xs text-foreground-muted",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.mutedForegroundClassName,
            )}
            numberOfLines={1}
          >
            {branch ? (
              <Text
                className={cn(
                  "font-mono text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
              >
                {branch}
              </Text>
            ) : null}
            {branch && props.environmentLabel ? "  ·  " : null}
            {props.environmentLabel ? (
              <Text
                className={cn(
                  "text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
              >
                {props.environmentLabel}
              </Text>
            ) : null}
          </Text>
        </View>
      ) : null}
    </>
  );

  return (
    <>
      {props.showPendingDivider ? (
        <ThreadListV2SectionDivider
          label={gt({ context: "section of tasks not yet sent" })`Unsent`}
          pane={props.pane}
        />
      ) : null}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={pendingTask.key}
        backgroundColor={rowAppearance.swipeBackgroundColor}
        containerStyle={rowAppearance.swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={deleteAction}
        secondaryAction={null}
        resetKey={pendingTask.key}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={pendingTask.title}
      >
        {() => (
          <Menu
            actions={(isDraft ? DRAFT_TASK_MENU_ACTIONS : PENDING_TASK_MENU_ACTIONS).map(
              (action) => ({
                ...action,
                title: m(action.title),
              }),
            )}
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            <RowPressable
              accessibilityHint={
                isDraft
                  ? gt`Opens the draft in the new task composer. Swipe left to discard.`
                  : gt`Sends when the environment reconnects. Opens the task for editing. Swipe left to delete.`
              }
              accessibilityLabel={pendingTask.title}
              accessibilityRole="button"
              accessibilityState={{ selected: props.selected ?? false }}
              key={pendingTask.key}
              className={rowAppearance.className}
              interactionClassName={rowAppearance.interactionClassName}
              interactionOpacity={rowAppearance.interactionOpacity}
              onPress={() => onSelectPendingTask(pendingTask)}
              style={rowAppearance.cardStyle}
            >
              {sidebarPane ? (
                rowContent
              ) : (
                <View>
                  <View className={THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME}>{rowContent}</View>
                  {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
                    <View className="ml-5 h-px bg-border-subtle" />
                  ) : null}
                </View>
              )}
            </RowPressable>
          </Menu>
        )}
      </ThreadSwipeable>
    </>
  );
});

export const ThreadListV2Row = memo(function ThreadListV2Row(props: {
  readonly outline?: ThreadGroupRow | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: ThreadListV2Variant;
  /** Shown under the title; null keeps the row as it is without a card. */
  readonly cardLine?: string | null;
  /** A slim row's project, on its own line above the title. */
  readonly projectLine?: string | null;
  /** "Settling in 12 min", in a quiet row's last hour before it settles. */
  readonly settlingLabel?: string;
  /** The self-filing list, where card rows share the slim rows' anatomy. */
  readonly selfFiling?: boolean;
  /** A Needs you row, whose card takes the primary tint as on web. */
  readonly needsYou?: boolean;
  /** First and last rows of a run, which round its grouped card. */
  readonly groupStart?: boolean;
  readonly groupEnd?: boolean;
  readonly hasQueuedMessages?: boolean;
  readonly snoozed?: boolean;
  readonly pinned?: boolean;
  readonly wokeAt: string | null;
  readonly snoozeWakeLabelText?: string;
  readonly timeLabel: string;
  readonly snoozePresetMinute: string | undefined;
  readonly resolvedSnoozePresets: ReadonlyArray<SnoozePreset> | undefined;
  readonly project: EnvironmentProject | null;
  /** Projects whose icons the row tries, in order, when its own checkout has none. */
  readonly projectIconFallbacks: ReadonlyArray<EnvironmentProject> | undefined;
  readonly providers: ReadonlyArray<ThreadListProvider> | undefined;
  readonly providerInstance: ThreadRowProviderInstance | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind;
  readonly rowLayout: SidebarRowLayout;
  readonly pane?: "screen" | "sidebar";
  readonly showTrailingDivider?: boolean;
  readonly selected?: boolean;
  readonly selectionMode?: boolean;
  readonly multiSelected?: boolean;
  readonly onStartMultiSelect?: (thread: EnvironmentThreadShell) => void;
  readonly onToggleMultiSelect?: (thread: EnvironmentThreadShell) => void;
  readonly fullSwipeWidth?: number;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onDeleteThread: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onRenameThread: (thread: EnvironmentThreadShell) => void;
  readonly onRegenerateThreadTitle: (thread: EnvironmentThreadShell) => void;
  readonly onSettleThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onSnoozeThread: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onUnsnoozeThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnsettleThread: (thread: EnvironmentThreadShell) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => void;
  readonly onPinThread: (thread: EnvironmentThreadShell) => void;
  readonly onUnpinThread: (thread: EnvironmentThreadShell) => void;
  readonly onSetThreadAutoSettle: (
    thread: EnvironmentThreadShell,
    enabled: boolean,
    options?: { readonly postpone?: boolean },
  ) => void;
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozePresets: ReadonlyArray<SnoozePresetSetting> | undefined;
  readonly pinningSupported: boolean;
  readonly autoSettleOptOutSupported: boolean;
  readonly titleRegenerationSupported: boolean;
  readonly canOperateThread: boolean;
  readonly triageOnly: boolean;
  readonly canShareWithGuest: boolean;
  readonly canMoveThreads: boolean;
  readonly reorderSupported?: boolean;
  readonly onMoveThread?: (
    thread: EnvironmentThreadShell,
    direction: ThreadMoveDestination,
  ) => void;
  readonly canMoveUp?: boolean;
  readonly canMoveDown?: boolean;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
  readonly activationKey?: string;
  readonly searchMatch?: EnvironmentThreadSearchMatch;
  readonly searchQuery?: string;
  readonly simultaneousSwipeGesture?: ComponentProps<typeof ThreadSwipeable>["simultaneousWith"];
  /** A sample row in the layout editor: no swipe actions, context menu, or live lookups. */
  readonly preview?: boolean;
}) {
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const metrics = useThreadRowMetrics();
  const { titleLineHeight, machineIconSize } = metrics;
  const metadataFontSize = useScaledTextRole("label").fontSize * fontScale;
  const summaryLineHeight = useScaledTextRole("footnote").lineHeight * fontScale;
  const gt = useGT();
  const m = useMessages();
  const {
    thread,
    variant,
    rowLayout,
    onSelectThread,
    onOpenThreadPullRequests,
    onDeleteThread,
    onRenameThread,
    onRegenerateThreadTitle,
    onNewThreadOnBranch,
    onSettleThread,
    onSnoozeThread,
    onUnsnoozeThread,
    onUnsettleThread,
    onArchiveThread,
    onPinThread,
    onUnpinThread,
    onSetThreadAutoSettle,
    onMoveThread,
    onStartMultiSelect,
    onToggleMultiSelect,
  } = props;
  const snoozedRow = props.snoozed === true;
  const pinnedRow = props.pinned === true;
  const workingLine = snoozedRow ? null : threadWorkingLine(thread);
  const cardLine = workingLine ?? props.cardLine ?? null;
  const projectLine = props.projectLine ?? null;
  const selectionMode = props.selectionMode === true;
  const multiSelected = selectionMode && props.multiSelected === true;
  const inFolder = variant === "folder";
  const dormant = useSwipeRowDormant(props.activationKey);

  const selectThread = () => onSelectThread(thread);
  const { providerStack, providerIconUrl } = useMemo(() => {
    const provider = props.providers?.find(
      (candidate) =>
        candidate.instanceId ===
        (thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId),
    );
    return {
      providerStack: resolveThreadListV2ProviderStack(thread, props.providers),
      providerIconUrl: provider?.iconUrl,
    };
  }, [thread, props.providers]);

  const providerInstance = props.providerInstance;
  const providerNameLabel = providerInstance
    ? providerInstanceNameLabel({
        provider: providerInstance.driverKind,
        iconUrl: providerIconUrl,
        displayName: providerInstance.displayName,
        showBadge: providerInstance.showBadge,
      })
    : null;
  const livePr = useThreadPr(props.preview ? null : thread);
  const pr = props.preview ? presentThreadLinkedPullRequests(thread.pullRequests, m) : livePr;
  const prBadgeLabel = pr ? resolveThreadPrBadgeAction(pr, m).accessibilityLabel : null;
  const handleOpenPullRequests = useCallback(() => {
    if (pr) onOpenThreadPullRequests(thread, pr);
  }, [onOpenThreadPullRequests, pr, thread]);

  const theme = useUniwindTheme();
  const sidebarPane = props.pane === "sidebar";
  const selected = props.selected === true;
  const rowAppearance = getThreadListV2RowAppearance(theme, sidebarPane, selected);
  // The full-width self-filing list sets each section's rows on a raised card.
  const grouped = props.selfFiling === true && !sidebarPane;
  const groupRadius =
    Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;
  const groupStartRadius = props.groupStart === true ? groupRadius : 0;
  const groupEndRadius = props.groupEnd === true ? groupRadius : 0;
  const swipeContainerStyle = grouped
    ? {
        marginHorizontal: GROUP_CARD_INSET,
        overflow: "hidden" as const,
        borderCurve: "continuous" as const,
        borderTopLeftRadius: groupStartRadius,
        borderTopRightRadius: groupStartRadius,
        borderBottomLeftRadius: groupEndRadius,
        borderBottomRightRadius: groupEndRadius,
      }
    : rowAppearance.swipeContainerStyle;
  // The Needs you card takes the primary tint, as on web.
  const screenIsDark = isDarkThemeColor(theme["--color-screen"]);
  const needsYouTint =
    grouped && props.needsYou === true
      ? screenIsDark
        ? flattenThemeColor(
            themeColorWithAlpha(theme["--color-primary"], 0.15),
            theme["--color-grouped-card"],
          )
        : // The deep primary reads lavender as a pale wash, so light mode uses a brighter blue.
          flattenThemeColor(themeColorWithAlpha("#2f6bff", 0.12), "#ffffff")
      : null;

  const rawStatus = resolveThreadListV2Status(thread);
  const status = resolveThreadListV2RowStatus(thread);
  const isUnread = status === "ready" && threadHasUnseenCompletion(thread);
  const showsWoke = status === "ready" && props.wokeAt !== null;
  const liveSyncing = useAtomValue(staleThreadRowEnvironmentIdsAtom, (ids) =>
    ids.has(thread.environmentId),
  );
  const syncing = !props.preview && liveSyncing;
  const settlingLabel = status === "ready" ? props.settlingLabel : undefined;
  const settling = settlingLabel !== undefined;
  const settlingEntry = settling ? { ...SETTLING_STATUS_LOOK, label: settlingLabel } : undefined;
  const autoSettled =
    status === "ready" && thread.settledOverride === "settled" && Boolean(thread.autoSettledAt);
  const statusEntry =
    threadRowStatusLabel(status, {
      goalActive: thread.goal?.status === "active",
      unread: false,
    }) ??
    // Auto settled in History; then an unread question, then Done; a read question below both.
    (autoSettled
      ? AUTO_SETTLED_STATUS_LABEL
      : status === "ready" && threadAskUnread(thread)
        ? QUESTION_STATUS_LABEL
        : // A completion read from rows that are still checking in can be old news.
          isUnread && !syncing
          ? DONE_STATUS_LABEL
          : status === "ready" && threadCardHasOpenAsk(thread.card)
            ? QUESTION_STATUS_LABEL
            : settlingEntry);
  const statusLabel = statusEntry && {
    ...statusEntry,
    label: statusEntry.label === null ? null : m(statusEntry.label),
  };
  const recede = shouldRecedeThreadListRow({
    status,
    isUnread,
    isWoke: showsWoke,
    isActive: false,
    isSelected: selected,
  });
  const fadeCard = shouldFadeThreadRow({ status, selected });
  const statusTint = selected
    ? null
    : showsWoke
      ? STATUS_TINT.warning
      : (statusEntry?.tint ?? null);
  const rowTint =
    statusTint === null
      ? needsYouTint
      : flattenThemeColor(
          themeColorWithAlpha(statusTint, screenIsDark ? 0.14 : 0.08),
          needsYouTint ??
            (grouped ? theme["--color-grouped-card"] : rowAppearance.swipeBackgroundColor),
        );
  const rowSurfaceClassName =
    rowTint !== null ? undefined : grouped ? "bg-grouped-card" : rowAppearance.className;
  const showsDone =
    statusEntry === DONE_STATUS_LABEL &&
    !showsWoke &&
    (variant === "card" || (!snoozedRow && thread.settledOverride !== "settled"));
  const hasLaterLead = snoozedRow && threadLaterLead(thread, { recheckLimit: null }) !== null;
  // Slim rows lead with a question, an about-to-settle countdown, or Auto settled in History.
  const showsSlimStatus =
    props.selfFiling === true &&
    !showsDone &&
    !hasLaterLead &&
    statusEntry !== undefined &&
    (statusEntry === QUESTION_STATUS_LABEL ||
      statusEntry === settlingEntry ||
      statusEntry === AUTO_SETTLED_STATUS_LABEL);
  const livePendingSync = useAtomValue(
    threadEnvironment.pendingSyncAtom(thread.environmentId),
    (threads) => threads.has(thread.id),
  );
  const pendingSync = !props.preview && livePendingSync;
  // Busy rows already fade, and rows that ask for something or wait to send stay clear.
  const syncDimmed = syncing && status === "ready" && !pendingSync;
  const isRegeneratingTitle = thread.titleRegeneration != null;
  const pendingLabel = gt({ context: "thread waiting to sync with its environment" })`Pending`;
  const timeLabel = pendingSync ? pendingLabel : props.timeLabel;
  const { snoozeWakeLabelText } = props;
  const liveHostPressure = useThreadHostPressureNote(thread.environmentId, thread.id);
  const hostPressure = props.preview ? null : liveHostPressure;
  const firstIssue = thread.issues?.[0];
  const issueCount = thread.issues?.length ?? 0;
  const issueBadgeLabel =
    issueCount === 1 && firstIssue
      ? gt`Open issue ${{ key: firstIssue.displayKey }}`
      : issueCount > 1
        ? gt`${plural(
            { count: issueCount },
            {
              one: part`${{ count: issueCount }} linked issue`,
              other: part`${{ count: issueCount }} linked issues`,
            },
          )}`
        : null;
  const baseAccessibilityLabel = threadListV2RowAccessibilityLabel(
    {
      title: workingLine ? `${thread.title}, ${workingLine}` : thread.title,
      variant,
      woke: !pendingSync && showsWoke,
      // Done is read only where the row shows it.
      statusLabel:
        pendingSync || (statusEntry === DONE_STATUS_LABEL && !showsDone)
          ? undefined
          : (statusLabel?.label ?? undefined),
      timeLabel,
      snoozeWakeLabel: snoozedRow && !pendingSync ? snoozeWakeLabelText : undefined,
      providerNameLabel,
      hasQueuedMessages: props.hasQueuedMessages === true,
      regeneratingTitle: isRegeneratingTitle,
    },
    m,
  );
  const threadAccessibilityLabel =
    hostPressure === null
      ? baseAccessibilityLabel
      : `${baseAccessibilityLabel}, ${hostPressure.title}`;
  // The group heading is drawn inside its first row, so that row announces it.
  const rowAccessibilityLabel = props.outline?.heading
    ? `${props.outline.heading}, ${threadAccessibilityLabel}`
    : threadAccessibilityLabel;

  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const clearFollowUp = useAtomCommand(threadEnvironment.clearFollowUp, {
    label: "cancel re-check",
  });
  const setStandingCheck = useAtomCommand(threadEnvironment.setStandingCheck, {
    label: "stop standing check",
  });
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const handleAcknowledgeWoke = useCallback(() => {
    if (selectionMode) {
      onToggleMultiSelect?.(thread);
      return;
    }
    if (props.preview || props.wokeAt === null) return;
    void visitThread({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, visitedAt: props.wokeAt },
    });
  }, [onToggleMultiSelect, props.preview, props.wokeAt, selectionMode, thread, visitThread]);
  // VoiceOver cannot focus buttons inside the accessible row.
  const rowAccessibilityActions = useMemo(
    () => [
      ...(prBadgeLabel && !props.preview
        ? [{ name: "openPullRequests", label: prBadgeLabel }]
        : []),
      ...(issueBadgeLabel && !props.preview
        ? [{ name: "openIssues", label: issueBadgeLabel }]
        : []),
      ...(showsWoke && !pendingSync && !props.preview
        ? [{ name: "dismissWoke", label: gt`Dismiss Woke notification` }]
        : []),
      ...(hostPressure ? [{ name: "hostPressure", label: hostPressure.title }] : []),
    ],
    [gt, hostPressure, issueBadgeLabel, pendingSync, prBadgeLabel, props.preview, showsWoke],
  );

  const handleDelete = useCallback(() => onDeleteThread(thread), [onDeleteThread, thread]);
  const handleRename = useCallback(() => onRenameThread(thread), [onRenameThread, thread]);
  const { canOperateThread, triageOnly, canShareWithGuest } = props;
  const canContinueElsewhere = props.canMoveThreads && threadCanStartHandoff(thread.handoff);
  const canMoveWorkspace =
    useCanMoveThreadWorkspace(thread.environmentId) &&
    thread.lineage.relationshipToParent !== "subagent" &&
    threadCanStartHandoff(thread.handoff) &&
    thread.archivedAt === null;
  const navigation = useNavigation();
  const handleOpenIssues = useCallback(() => {
    if (issueCount === 1 && firstIssue) {
      navigation.dispatch(
        StackActions.push("Issue", {
          environmentId: String(thread.environmentId),
          projectId: String(firstIssue.projectId),
          tracker: firstIssue.tracker,
          host: firstIssue.host,
          scope: firstIssue.scope,
          issueKey: firstIssue.key,
        }),
      );
      return;
    }
    onSelectThread(thread);
  }, [firstIssue, issueCount, navigation, onSelectThread, thread]);
  const handleRegenerateTitle = useCallback(
    () => onRegenerateThreadTitle(thread),
    [onRegenerateThreadTitle, thread],
  );
  const handleSettle = useCallback(() => onSettleThread(thread), [onSettleThread, thread]);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  // Recycling changes identity without remounting; clear local UI directly because equality may skip the render closure.
  const rowIdentity = `${thread.environmentId}:${thread.id}`;
  const [boundIdentity, setBoundIdentity] = useState(rowIdentity);
  if (boundIdentity !== rowIdentity) {
    setBoundIdentity(rowIdentity);
    setCustomSnoozeOpen(false);
  }
  const handleSnooze = useCallback(
    (snoozedUntil: string) => onSnoozeThread(thread, snoozedUntil),
    [onSnoozeThread, thread],
  );
  const handleUnsnooze = useCallback(() => onUnsnoozeThread(thread), [onUnsnoozeThread, thread]);
  const handleUnsettle = useCallback(() => onUnsettleThread(thread), [onUnsettleThread, thread]);
  const handlePin = useCallback(() => onPinThread(thread), [onPinThread, thread]);
  const handleUnpin = useCallback(() => onUnpinThread(thread), [onUnpinThread, thread]);
  const handleSetAutoSettle = useCallback(
    (enabled: boolean) => onSetThreadAutoSettle(thread, enabled),
    [onSetThreadAutoSettle, thread],
  );
  const handlePostponeSettle = useCallback(
    () => onSetThreadAutoSettle(thread, true, { postpone: true }),
    [onSetThreadAutoSettle, thread],
  );
  const handleMoveUp = useCallback(() => onMoveThread?.(thread, "up"), [onMoveThread, thread]);
  const handleMoveDown = useCallback(() => onMoveThread?.(thread, "down"), [onMoveThread, thread]);
  const handleArchive = useCallback(() => onArchiveThread(thread), [onArchiveThread, thread]);

  // Trail rows are slim too, but only settled ones un-settle.
  const canUnsettle = variant === "slim" && thread.settledOverride === "settled";
  // The gate's only time-dependent edge is the queued-turn grace window, so its
  // expiry is known without a clock: evaluate at the message's own timestamp.
  // A gate held by runtime status has no expiry, and no clock tick opens it.
  const snoozeGateExpiryMs = props.snoozeSupported
    ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
    : null;
  // The window is inclusive, so wake just past it.
  const snoozeGateNowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  const swipeActions = resolveThreadListV2SwipeActions({
    settled: canUnsettle,
    settlementSupported: props.settlementSupported,
    snoozeSupported: props.snoozeSupported,
    snoozable: canSnooze(thread, { now: snoozeGateNow }),
    snoozed: snoozedRow,
  });
  const snoozePresets =
    swipeActions.secondary === "snooze" && props.snoozePresetMinute && props.resolvedSnoozePresets
      ? props.resolvedSnoozePresets
      : resolveThreadListV2SnoozePresets(
          {
            secondary: swipeActions.secondary,
            now: props.snoozePresetMinute ?? snoozeGateNow,
            presets: props.snoozePresets,
          },
          m,
        );
  const snoozePresetActions = useMemo<MenuAction[]>(
    () => [
      ...snoozePresets.map((preset) => ({
        id: `snooze:${preset.id}`,
        title: preset.label,
        subtitle: preset.whenLabel,
      })),
      { id: "snooze:custom", title: gt({ context: "custom snooze time" })`Custom…` },
      { id: "later:set-aside", title: gt`Set aside` },
    ],
    [gt, snoozePresets],
  );
  const reorderMenuItems = useMemo<MenuAction[]>(
    () =>
      props.reorderSupported === true
        ? [
            { id: "arrange", title: gt`Arrange threads…`, image: "line.3.horizontal" },
            {
              id: "move-up",
              title: gt`Move up`,
              image: "arrow.up",
              attributes: { disabled: props.canMoveUp !== true },
            } satisfies MenuAction,
            {
              id: "move-down",
              title: gt`Move down`,
              image: "arrow.down",
              attributes: { disabled: props.canMoveDown !== true },
            } satisfies MenuAction,
          ]
        : props.pinningSupported
          ? [{ id: "arrange", title: gt`Arrange threads…`, image: "line.3.horizontal" }]
          : [],
    [gt, props.canMoveDown, props.canMoveUp, props.pinningSupported, props.reorderSupported],
  );
  const pinMenuItems = useMemo<MenuAction[]>(
    () =>
      props.pinningSupported
        ? [
            thread.pinnedAt != null
              ? {
                  id: "unpin",
                  title: gt({ context: "verb, thread action" })`Unpin`,
                  image: "pin.slash",
                }
              : { id: "pin", title: gt({ context: "verb, thread action" })`Pin`, image: "pin" },
          ]
        : [],
    [gt, props.pinningSupported, thread.pinnedAt],
  );
  const autoSettleMenuItems = useMemo<MenuAction[]>(
    () =>
      props.autoSettleOptOutSupported
        ? [
            {
              id: "auto-settle",
              title: gt`Auto-settle behavior`,
              image: "timer",
              subactions: [
                {
                  id: "auto-settle:enabled",
                  title: gt`Follow settings`,
                  state: thread.autoSettleDisabledAt == null ? "on" : "off",
                },
                {
                  id: "auto-settle:disabled",
                  title: gt({ context: "never auto-settle this thread" })`Never`,
                  state: thread.autoSettleDisabledAt == null ? "off" : "on",
                },
              ],
            } satisfies MenuAction,
          ]
        : [],
    [gt, props.autoSettleOptOutSupported, thread.autoSettleDisabledAt],
  );
  const canTurnIntoProject = canTurnThreadIntoProject(thread);
  const titleMenuItems = useMemo<MenuAction[]>(
    () => [
      {
        id: "rename",
        title: gt({ context: "verb, thread action" })`Rename`,
        image: "square.and.pencil",
      },
      ...buildThreadTitleRegenerationMenuItems(
        {
          supported: props.titleRegenerationSupported,
          isRegenerating: isRegeneratingTitle,
        },
        m,
      ),
      ...(thread.latestRun?.completedAt != null && threadCanArchive(thread.runtime)
        ? [{ id: "mark-unread", title: gt`Mark unread`, image: "envelope.badge" }]
        : []),
      ...(canTurnIntoProject
        ? [
            {
              id: "turn-into-project",
              title: gt`Turn into project`,
              image: "folder.badge.plus",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
    ],
    [
      canTurnIntoProject,
      gt,
      m,
      props.titleRegenerationSupported,
      thread.latestRun,
      thread.runtime,
      isRegeneratingTitle,
    ],
  );
  const menuActions = useMemo<MenuAction[]>(() => {
    const nested = Platform.OS === "ios";
    const localized = (action: UnresolvedMenuAction): MenuAction => ({
      ...action,
      title: m(action.title),
    });
    const direct: MenuAction[] = [
      ...(onStartMultiSelect
        ? [
            {
              id: "select",
              title: gt({ context: "verb, enters multi-select mode for threads" })`Select`,
              image: "checkmark.circle",
            },
          ]
        : []),
      ...(thread.branch
        ? [
            {
              id: "new-thread-on-branch",
              title: getThreadListV2NewBranchMenuTitle(thread.branch, m),
              image: "square.and.pencil",
            },
          ]
        : []),
      { id: "copy-thread", title: gt`Copy thread`, image: "text.bubble" },
      { id: "copy-thread-id", title: gt`Copy thread ID`, image: "doc.on.doc" },
      ...(canShareWithGuest
        ? [{ id: "share-guest", title: gt`Share with guest`, image: "person.badge.plus" }]
        : []),
      ...(canMoveWorkspace
        ? [
            {
              id: "move-workspace",
              title: gt`Move to project…`,
              image: "folder",
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
      ...(canContinueElsewhere
        ? [
            {
              id: "continue-elsewhere",
              title: gt`Continue on another machine`,
              image: "arrow.up.right",
              // The server refuses a move while a turn runs.
              attributes: { disabled: !threadCanArchive(thread.runtime) },
            } satisfies MenuAction,
          ]
        : []),
    ];
    if (snoozedRow) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [
            ...direct,
            localized(SNOOZED_MENU_ACTIONS[0]!),
            ...threadListV2LaterMenuActions(thread),
          ],
          reorder: [],
          pin: [],
          secondary: [
            ...titleMenuItems,
            ...autoSettleMenuItems,
            localized(LEGACY_MENU_ACTIONS[0]!),
            localized(SNOOZED_MENU_ACTIONS[1]!),
          ],
        },
        m,
      );
    }
    if (!props.settlementSupported) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(LEGACY_MENU_ACTIONS[0]!)],
          reorder: reorderMenuItems,
          pin: pinMenuItems,
          secondary: [...titleMenuItems, localized(LEGACY_MENU_ACTIONS[1]!)],
        },
        m,
      );
    }
    if (canUnsettle) {
      return layoutThreadListV2RowMenuActions(
        {
          nested,
          direct: [...direct, localized(SLIM_MENU_ACTIONS[0]!)],
          reorder: reorderMenuItems.filter(
            (action) => action.id !== "move-up" && action.id !== "move-down",
          ),
          pin: pinMenuItems,
          secondary: [
            ...titleMenuItems,
            ...autoSettleMenuItems,
            localized(LEGACY_MENU_ACTIONS[0]!),
            localized(SLIM_MENU_ACTIONS[1]!),
          ],
        },
        m,
      );
    }
    return layoutThreadListV2RowMenuActions(
      {
        nested,
        direct: [
          ...direct,
          localized(CARD_MENU_ACTIONS[0]!),
          ...(settling && props.autoSettleOptOutSupported
            ? [
                {
                  id: "postpone-settle",
                  title: threadSettlePostponeLabel(thread, m),
                  image: "timer",
                },
              ]
            : []),
          ...(swipeActions.secondary === "snooze"
            ? [
                {
                  id: "snooze",
                  title: gt({ context: "verb, thread action" })`Snooze`,
                  image: "clock",
                  subactions: snoozePresetActions,
                },
              ]
            : []),
          // An agent can arm a re-check before the thread files into Later.
          ...threadListV2LaterMenuActions(thread),
        ],
        reorder: reorderMenuItems,
        pin: pinMenuItems,
        secondary: [
          ...titleMenuItems,
          ...autoSettleMenuItems,
          localized(LEGACY_MENU_ACTIONS[0]!),
          localized(CARD_MENU_ACTIONS[1]!),
        ],
      },
      m,
    );
  }, [
    autoSettleMenuItems,
    canShareWithGuest,
    canContinueElsewhere,
    canMoveWorkspace,
    onStartMultiSelect,
    canUnsettle,
    pinMenuItems,
    props.autoSettleOptOutSupported,
    props.settlementSupported,
    reorderMenuItems,
    settling,
    snoozePresetActions,
    snoozedRow,
    gt,
    m,
    swipeActions.secondary,
    thread,
    titleMenuItems,
  ]);
  const handleMenuAction = useCallback(
    ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
      if (nativeEvent.event === "select") {
        onStartMultiSelect?.(thread);
        return;
      }
      if (nativeEvent.event === "new-thread-on-branch") onNewThreadOnBranch(thread);
      if (nativeEvent.event === "settle") handleSettle();
      if (nativeEvent.event === "unsettle") handleUnsettle();
      if (nativeEvent.event === "unsnooze") handleUnsnooze();
      if (nativeEvent.event === "later:set-aside") handleSnooze(THREAD_SET_ASIDE_UNTIL);
      if (nativeEvent.event === "later:cancel-recheck") {
        void clearFollowUp({ environmentId: thread.environmentId, input: { threadId: thread.id } });
      }
      if (nativeEvent.event === "later:stop-standing-check") {
        void setStandingCheck({
          environmentId: thread.environmentId,
          input: { threadId: thread.id, enabled: false },
        });
      }
      if (nativeEvent.event === "pin") handlePin();
      if (nativeEvent.event === "unpin") handleUnpin();
      if (nativeEvent.event === "auto-settle:enabled") handleSetAutoSettle(true);
      if (nativeEvent.event === "auto-settle:disabled") handleSetAutoSettle(false);
      if (nativeEvent.event === "postpone-settle") handlePostponeSettle();
      if (nativeEvent.event === "arrange") appAtomRegistry.set(threadArrangementOpenAtom, true);
      if (nativeEvent.event === "move-up") handleMoveUp();
      if (nativeEvent.event === "move-down") handleMoveDown();
      if (nativeEvent.event === "archive") handleArchive();
      if (nativeEvent.event === "rename") handleRename();
      if (nativeEvent.event === "regenerate-title") handleRegenerateTitle();
      if (nativeEvent.event === "turn-into-project") void turnThreadIntoProject(thread);
      if (nativeEvent.event === "mark-unread") {
        void markThreadUnread({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
      }
      if (nativeEvent.event === "copy-thread") {
        const target = threadChipCopyTarget(
          { environmentId: thread.environmentId, threadId: thread.id },
          thread.title,
          undefined,
          m,
        );
        void copyThreadReference(target).then((didCopy) => {
          if (!didCopy) Dialog.alert(target.failureTitle, gt`Try copying this thread again.`);
        });
      }
      if (nativeEvent.event === "copy-thread-id") {
        copyTextWithHaptic(thread.id, { target: "thread-id" });
      }
      if (nativeEvent.event === "share-guest") {
        navigation.navigate("ThreadGuestShare", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
      }
      if (nativeEvent.event === "move-workspace") {
        navigation.navigate("ThreadWorkspace", {
          environmentId: thread.environmentId,
          threadId: thread.id,
          mode: "project",
        });
      }
      if (nativeEvent.event === "continue-elsewhere") {
        navigation.navigate("ThreadHandoff", {
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
      }
      if (nativeEvent.event === "delete") handleDelete();
      if (nativeEvent.event === "snooze:custom") {
        setCustomSnoozeOpen(true);
        return;
      }
      const snoozeSelection = resolveThreadListV2SnoozeMenuSelection({
        event: nativeEvent.event,
        displayedPresets: snoozePresets,
        now: new Date(),
        presets: props.snoozePresets,
      });
      if (snoozeSelection._tag === "selected") {
        handleSnooze(snoozeSelection.preset.snoozedUntil);
      } else if (snoozeSelection._tag === "expired") {
        Dialog.alert(
          gt`Could not snooze thread`,
          gt`That snooze time has passed. Choose another time.`,
        );
      }
    },
    [
      gt,
      m,
      onNewThreadOnBranch,
      onStartMultiSelect,
      thread,
      navigation,
      handleArchive,
      handleDelete,
      handleRegenerateTitle,
      handleRename,
      handleMoveDown,
      handleMoveUp,
      handlePin,
      handleSettle,
      handleSnooze,
      handleSetAutoSettle,
      handlePostponeSettle,
      handleUnpin,
      handleUnsettle,
      handleUnsnooze,
      clearFollowUp,
      setStandingCheck,
      markThreadUnread,
      setCustomSnoozeOpen,
      snoozePresets,
      props.snoozePresets,
    ],
  );
  const primaryAction = useMemo(() => {
    if (swipeActions.primary === "archive") {
      return {
        accessibilityLabel: gt`Archive ${{ title: thread.title }}`,
        icon: "archivebox" as const,
        label: gt({ context: "verb, thread action" })`Archive`,
        swipeHint: gt`Opens the thread. Swipe left to archive.`,
        swipeSnoozeHint: gt`Opens the thread. Swipe left for archive and snooze actions.`,
        onPress: handleArchive,
      };
    }
    if (swipeActions.primary === "unsnooze") {
      return {
        accessibilityLabel: gt`Wake ${{ title: thread.title }} now`,
        icon: "clock" as const,
        label: gt({ context: "verb, thread action" })`Wake`,
        swipeHint: gt`Opens the thread. Swipe left to wake.`,
        swipeSnoozeHint: gt`Opens the thread. Swipe left for wake and snooze actions.`,
        onPress: handleUnsnooze,
      };
    }
    return swipeActions.primary === "unsettle"
      ? {
          accessibilityLabel: gt`Un-settle ${{ title: thread.title }}`,
          icon: "arrow.uturn.backward" as const,
          label: gt({ context: "verb, thread action" })`Un-settle`,
          swipeHint: gt`Opens the thread. Swipe left to un-settle.`,
          swipeSnoozeHint: gt`Opens the thread. Swipe left for un-settle and snooze actions.`,
          onPress: handleUnsettle,
        }
      : {
          accessibilityLabel: gt`Settle ${{ title: thread.title }}`,
          icon: "checkmark" as const,
          label: gt({ context: "verb, thread action" })`Settle`,
          swipeHint: gt`Opens the thread. Swipe left to settle.`,
          swipeSnoozeHint: gt`Opens the thread. Swipe left for settle and snooze actions.`,
          onPress: handleSettle,
        };
  }, [
    gt,
    handleArchive,
    handleSettle,
    handleUnsettle,
    handleUnsnooze,
    swipeActions.primary,
    thread.title,
  ]);
  const secondaryAction = useMemo(
    () =>
      swipeActions.secondary === "snooze"
        ? {
            accessibilityLabel: gt`Choose when to snooze ${{ title: thread.title }}`,
            icon: "clock" as const,
            label: gt({ context: "verb, thread action" })`Snooze`,
            menu: {
              actions: snoozePresetActions,
              onPressAction: handleMenuAction,
              title: gt`Snooze until`,
            },
            onPress: () => undefined,
          }
        : null,
    [gt, handleMenuAction, snoozePresetActions, swipeActions.secondary, thread.title],
  );
  const canSwipe =
    canOperateThread || (triageOnly && TRIAGE_MENU_ACTION_IDS.has(swipeActions.primary));
  const swipeAccessibilityHint = !canSwipe
    ? gt`Opens the thread`
    : secondaryAction === null
      ? primaryAction.swipeHint
      : primaryAction.swipeSnoozeHint;

  const mailCard = props.selfFiling === true && !sidebarPane;
  const rowBranch = nonMainlineBranchName(thread.branch);
  const unreadDot = showsDone ? (
    <View className="size-1.5 shrink-0 self-center rounded-full bg-adaptive-emerald-600-400" />
  ) : null;
  const statusDuration =
    status === "preparing" || status === "working" ? (
      <ThreadListV2Duration
        environmentId={thread.environmentId}
        startedAt={resolveThreadWorkingStartedAt(thread)}
        leadingSpace={statusLabel?.label != null}
      />
    ) : status === "waiting" ? (
      <ThreadListV2Duration
        environmentId={thread.environmentId}
        startedAt={thread.latestRun?.completedAt ?? null}
        leadingSpace={statusLabel?.label != null}
      />
    ) : null;
  // A finished card row whose question was read and left leads with it, after Done's check.
  const owedLead = statusEntry === DONE_STATUS_LABEL ? threadCardQuestionLabel(thread.card) : null;
  const cardStatusLead = showsWoke
    ? {
        icon: "bell.badge" as const,
        iconTintClassName: selected
          ? selectedThreadRowColors.iconTintClassName
          : "accent-warning-foreground",
        className: selected
          ? selectedThreadRowColors.foregroundClassName
          : "text-warning-foreground",
        label: gt({ context: "thread came back from snooze" })`Woke`,
        onPress: handleAcknowledgeWoke,
        accessibilityLabel: gt`Dismiss Woke notification`,
      }
    : owedLead !== null
      ? {
          // The run is done, so it keeps Done's green check; the word says a question is left.
          icon: DONE_STATUS_LABEL.icon,
          iconTintClassName: selected
            ? selectedThreadRowColors.iconTintClassName
            : DONE_STATUS_LABEL.iconTintClassName,
          className: selected ? selectedThreadRowColors.foregroundClassName : "text-foreground",
          label: owedLead,
        }
      : statusLabel
        ? {
            icon: statusLabel.icon,
            iconTintClassName: selected
              ? selectedThreadRowColors.iconTintClassName
              : statusLabel.iconTintClassName,
            className: selected
              ? selectedThreadRowColors.foregroundClassName
              : statusLabel.className,
            label: (
              <>
                {statusLabel.label}
                {statusDuration}
              </>
            ),
          }
        : null;
  // The time keeps the top right; status leads the summary line instead.
  const mailTrailing = (
    <View className="flex-row items-center gap-1.5">
      {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
      {pinnedRow ? (
        <SymbolView
          name="pin"
          size={11}
          tintColorClassName={rowAppearance.mutedIconTintClassName}
          type="monochrome"
        />
      ) : null}
      {hostPressure ? (
        <ThreadHostPressureIcon
          note={hostPressure}
          tintColorClassName={
            selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
          }
        />
      ) : null}
      <Text
        className={cn(
          "text-xs tabular-nums",
          selected
            ? selectedThreadRowColors.mutedForegroundClassName
            : rowAppearance.tertiaryForegroundClassName,
        )}
      >
        {timeLabel}
      </Text>
    </View>
  );
  // The project and branch close the row in small text: the title leads, the repeated metadata recedes.
  const projectFooter = (
    <View className="mt-1 flex-row items-center gap-1.5">
      {props.project ? (
        <ProjectFavicon
          environmentId={thread.environmentId}
          faviconPath={props.project.faviconPath}
          projectIcon={props.project.projectIcon}
          size={Math.round(metadataFontSize)}
          projectTitle={props.project.title}
          workspaceRoot={props.project.workspaceRoot}
        />
      ) : null}
      <Text
        className={cn(
          "shrink text-2xs",
          selected
            ? selectedThreadRowColors.mutedForegroundClassName
            : rowAppearance.tertiaryForegroundClassName,
        )}
        numberOfLines={1}
      >
        {projectLine}
      </Text>
      {rowBranch ? (
        <>
          <SymbolView
            name="arrow.triangle.branch"
            size={Math.round(metadataFontSize * 0.8)}
            tintColorClassName={
              selected
                ? selectedThreadRowColors.mutedIconTintClassName
                : rowAppearance.tertiaryIconTintClassName
            }
            type="monochrome"
          />
          <Text
            className={cn(
              "shrink text-2xs",
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.tertiaryForegroundClassName,
            )}
            ellipsizeMode="middle"
            numberOfLines={1}
          >
            {rowBranch}
          </Text>
        </>
      ) : null}
    </View>
  );
  const cardTitle = (
    <Text
      className={cn(
        "flex-1 text-base",
        !recede && "font-t3-semibold",
        selected ? selectedThreadRowColors.foregroundClassName : rowAppearance.foregroundClassName,
        isRegeneratingTitle && "opacity-55",
      )}
      numberOfLines={2}
    >
      {thread.title}
    </Text>
  );
  const projectIconFallbacks = props.projectIconFallbacks ?? [];
  const rowItemContent: ThreadRowItemContent = {
    environmentId: thread.environmentId,
    title: thread.title,
    titleClassName: cn(
      "text-base",
      !recede && "font-t3-semibold",
      selected ? selectedThreadRowColors.foregroundClassName : rowAppearance.foregroundClassName,
      isRegeneratingTitle && "opacity-55",
    ),
    project: props.project,
    projectIconFallbacks,
    branch: thread.branch,
    isWorktree: Boolean(thread.worktreePath?.trim()),
    issues: thread.issues,
    issueAction:
      !props.preview && !selectionMode && issueBadgeLabel
        ? { label: issueBadgeLabel, onPress: handleOpenIssues }
        : null,
    pr,
    pullRequestAction:
      !props.preview && !selectionMode && prBadgeLabel
        ? { label: prBadgeLabel, onPress: handleOpenPullRequests }
        : null,
    environmentLabel: props.environmentLabel,
    environmentMachine: props.environmentMachine,
    agents: providerInstance
      ? {
          instance: providerInstance,
          iconUrl: providerIconUrl,
          nameLabel: props.outline?.differences.model
            ? formatModelSlugName(thread.modelSelection.model)
            : providerNameLabel,
          earlier: props.outline ? [] : providerStack.slice(0, -1),
        }
      : null,
    subagents: thread.runningSubagentCount ?? 0,
    timeLabel,
    metrics,
    tone: {
      text: selected
        ? selectedThreadRowColors.mutedForegroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      icon: selected
        ? selectedThreadRowColors.mutedIconTintClassName
        : rowAppearance.tertiaryIconTintClassName,
      mutedIcon: rowAppearance.mutedIconTintClassName,
      time: selected
        ? selectedThreadRowColors.foregroundClassName
        : rowAppearance.tertiaryForegroundClassName,
      providerSurfaceColor: rowAppearance.providerIconSurfaceColor,
    },
  };
  const showsError =
    (rawStatus === "failed" || rawStatus === "limited") && Boolean(thread.runtime?.lastError);
  // The self-filing list's own card: title, then the status-led summary, then project and branch.
  const mailCardContent = (
    <>
      <View className="flex-row items-start gap-2">
        {unreadDot}
        {cardTitle}
        <View className="justify-center" style={{ height: titleLineHeight }}>
          {mailTrailing}
        </View>
      </View>
      {cardStatusLead || cardLine ? (
        <View className="mt-0.5">
          <ThreadRowStatusLine
            lead={cardStatusLead}
            text={cardLine}
            textClassName={
              selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : rowAppearance.mutedForegroundClassName
            }
            numberOfLines={2}
            lineHeight={summaryLineHeight}
          />
        </View>
      ) : null}
      {projectLine ? projectFooter : null}
      {props.searchMatch ? (
        <View className="mt-1">
          <ThreadSearchMatchExcerpt
            sidebar={sidebarPane}
            match={props.searchMatch}
            query={props.searchQuery ?? ""}
            selected={selected}
          />
        </View>
      ) : null}
      {showsError || props.environmentLabel || pr ? (
        <View className="mt-1 flex-row items-center gap-2">
          {showsError ? (
            <Text
              className={cn(
                "flex-1 text-xs",
                selected
                  ? selectedThreadRowColors.mutedForegroundClassName
                  : status === "limited"
                    ? "text-warning-foreground"
                    : "text-danger-foreground",
              )}
              numberOfLines={1}
            >
              {thread.runtime?.lastError}
            </Text>
          ) : props.environmentLabel ? (
            <View className="min-w-0 flex-1 flex-row items-center gap-1">
              {props.environmentMachine ? (
                <EnvironmentMachineSymbol
                  kind={props.environmentMachine}
                  size={machineIconSize}
                  tintColorClassName={
                    selected
                      ? selectedThreadRowColors.mutedIconTintClassName
                      : rowAppearance.tertiaryIconTintClassName
                  }
                />
              ) : null}
              <Text
                className={cn(
                  "shrink text-xs",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.tertiaryForegroundClassName,
                )}
                numberOfLines={1}
              >
                {props.environmentLabel}
              </Text>
            </View>
          ) : (
            <View className="flex-1" />
          )}
          {pr
            ? threadRowItemNode(
                { id: "pullRequest", form: null, key: "pullRequest" },
                rowItemContent,
              )
            : null}
        </View>
      ) : null}
    </>
  );
  const hasTopTrailing = Boolean(props.hasQueuedMessages || pinnedRow || hostPressure);
  const statusNode = pendingSync ? (
    <Text className={cn("text-xs", rowItemContent.tone.time)}>{pendingLabel}</Text>
  ) : showsWoke ? (
    <ThreadRowStatus
      environmentId={thread.environmentId}
      selected={selected}
      value={{ kind: "woke", onDismiss: handleAcknowledgeWoke }}
    />
  ) : statusEntry ? (
    <ThreadRowStatus
      environmentId={thread.environmentId}
      selected={selected}
      value={{
        kind: "run",
        label: statusEntry,
        timerStartedAt:
          status === "preparing" || status === "working"
            ? resolveThreadWorkingStartedAt(thread)
            : status === "waiting"
              ? (thread.latestRun?.completedAt ?? null)
              : null,
      }}
    />
  ) : undefined;
  const cardContent = mailCard ? (
    mailCardContent
  ) : (
    <ThreadRowLines
      content={rowItemContent}
      layout={props.outline?.differences.layout ?? rowLayout}
      titleLeading={unreadDot}
      error={
        showsError
          ? {
              text: thread.runtime?.lastError ?? "",
              className: selected
                ? selectedThreadRowColors.mutedForegroundClassName
                : status === "limited"
                  ? "text-warning-foreground"
                  : "text-danger-foreground",
            }
          : null
      }
      topTrailing={
        hasTopTrailing ? (
          <>
            {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
            {pinnedRow ? (
              <SymbolView
                name="pin"
                size={11}
                tintColorClassName={
                  selected
                    ? selectedThreadRowColors.mutedIconTintClassName
                    : rowAppearance.mutedIconTintClassName
                }
                type="monochrome"
              />
            ) : null}
            {hostPressure ? (
              <ThreadHostPressureIcon
                note={hostPressure}
                tintColorClassName={
                  selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
                }
              />
            ) : null}
          </>
        ) : undefined
      }
      status={statusNode}
      belowTitle={
        cardLine || props.searchMatch ? (
          <>
            {cardLine ? (
              <Text
                className={cn(
                  "text-sm",
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName,
                )}
                numberOfLines={2}
              >
                {cardLine}
              </Text>
            ) : null}
            {props.searchMatch ? (
              <View className={cardLine ? "mt-1" : undefined}>
                <ThreadSearchMatchExcerpt
                  sidebar={sidebarPane}
                  match={props.searchMatch}
                  query={props.searchQuery ?? ""}
                  selected={selected}
                />
              </View>
            ) : null}
          </>
        ) : null
      }
    />
  );

  const slimTrailing = (
    <View className="flex-row items-center gap-1">
      {props.hasQueuedMessages ? <QueuedMessageIcon selected={selected} /> : null}
      <Text
        className={cn(
          "text-xs tabular-nums",
          selected
            ? selectedThreadRowColors.mutedForegroundClassName
            : snoozedRow
              ? rowAppearance.mutedForegroundClassName
              : rowAppearance.tertiaryForegroundClassName,
        )}
      >
        {!pendingSync && snoozedRow && snoozeWakeLabelText !== undefined
          ? snoozeWakeLabelText
          : timeLabel}
      </Text>
    </View>
  );

  const slimLead = showsDone
    ? {
        icon: DONE_STATUS_LABEL.icon,
        iconTintClassName: selected
          ? selectedThreadRowColors.iconTintClassName
          : DONE_STATUS_LABEL.iconTintClassName,
        className: selected
          ? selectedThreadRowColors.foregroundClassName
          : DONE_STATUS_LABEL.className,
        label: gt({ context: "thread status, turn finished" })`Done`,
      }
    : showsSlimStatus && statusLabel
      ? {
          icon: statusLabel.icon,
          iconTintClassName: selected
            ? selectedThreadRowColors.iconTintClassName
            : statusLabel.iconTintClassName,
          className: selected ? selectedThreadRowColors.foregroundClassName : statusLabel.className,
          label: statusLabel.label,
        }
      : null;
  const slimLine = showsDone
    ? threadRowLineText({ owed: threadCardQuestionLabel(thread.card), line: cardLine })
    : cardLine;

  const fadedCardContent = props.outline ? (
    <View>
      {props.outline.heading ? (
        <Text
          className={cn(
            "mb-2 font-t3-medium text-sm",
            selected
              ? selectedThreadRowColors.foregroundClassName
              : rowAppearance.foregroundClassName,
          )}
          numberOfLines={1}
        >
          {props.outline.heading}
        </Text>
      ) : null}
      <View className="ml-1 border-l border-border-subtle pl-3">
        {fadeCard ? (
          <View style={{ opacity: 0.55 }}>{cardContent}</View>
        ) : syncDimmed ? (
          <View style={SYNC_DIMMED_STYLE}>{cardContent}</View>
        ) : (
          cardContent
        )}
        {snoozedRow && snoozeWakeLabelText ? (
          <Text className={cn("text-xs", rowItemContent.tone.text)}>{snoozeWakeLabelText}</Text>
        ) : null}
      </View>
    </View>
  ) : fadeCard ? (
    <View style={{ opacity: 0.55 }}>{cardContent}</View>
  ) : syncDimmed ? (
    <View style={SYNC_DIMMED_STYLE}>{cardContent}</View>
  ) : (
    cardContent
  );

  const selectionCheckbox = selectionMode ? (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      className="justify-center"
      style={variant === "card" ? { height: metrics.titleLineHeight } : undefined}
    >
      <View
        className={cn(
          "items-center justify-center",
          multiSelected ? "border-primary bg-primary" : "border-secondary-border bg-transparent",
        )}
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: 1.75,
        }}
      >
        {multiSelected ? (
          <SymbolView
            name="checkmark"
            size={12}
            tintColorClassName="accent-primary-foreground"
            type="monochrome"
            weight="bold"
          />
        ) : null}
      </View>
    </View>
  ) : null;

  const selectableCardContent = selectionMode ? (
    <View className="flex-row items-start gap-3">
      {selectionCheckbox}
      <View className="min-w-0 flex-1">{fadedCardContent}</View>
    </View>
  ) : (
    fadedCardContent
  );

  const showsSlimIssues =
    Boolean(firstIssue) && !rowLayout.hidden.some((token) => token.id === "issues");
  const slimAccessibilityActions = useMemo(
    () => [
      ...(showsSlimIssues && issueBadgeLabel && !props.preview
        ? [{ name: "openIssues", label: issueBadgeLabel }]
        : []),
      ...(inFolder && showsWoke && !pendingSync && !props.preview
        ? [{ name: "dismissWoke", label: gt`Dismiss Woke notification` }]
        : []),
      ...(hostPressure ? [{ name: "hostPressure", label: hostPressure.title }] : []),
    ],
    [
      gt,
      hostPressure,
      inFolder,
      issueBadgeLabel,
      pendingSync,
      props.preview,
      showsSlimIssues,
      showsWoke,
    ],
  );

  const selectionHint = multiSelected ? gt`Deselects this thread.` : gt`Selects this thread.`;
  const rowBackgroundClassName = rowSurfaceClassName;
  const rowBackgroundColor =
    multiSelected && !selected ? theme["--color-thread-hover"] : (rowTint ?? undefined);
  const cardStyle =
    rowBackgroundColor === undefined
      ? rowAppearance.cardStyle
      : { ...rowAppearance.cardStyle, backgroundColor: rowBackgroundColor };
  const slimStyle =
    rowBackgroundColor === undefined
      ? rowAppearance.style
      : { ...rowAppearance.style, backgroundColor: rowBackgroundColor };

  const rowContent = (close: () => void) =>
    variant === "card" || props.outline ? (
      <RowPressable
        key={`${thread.environmentId}:${thread.id}`}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        className={rowBackgroundClassName}
        accessibilityHint={
          selectionMode ? selectionHint : props.preview ? undefined : swipeAccessibilityHint
        }
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
        accessibilityActions={selectionMode ? undefined : rowAccessibilityActions}
        onAccessibilityAction={
          selectionMode
            ? undefined
            : (event) => {
                if (event.nativeEvent.actionName === "openPullRequests") handleOpenPullRequests();
                if (event.nativeEvent.actionName === "openIssues") handleOpenIssues();
                if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
                if (event.nativeEvent.actionName === "hostPressure" && hostPressure) {
                  showThreadHostPressureNote(hostPressure);
                }
              }
        }
        onPress={() => {
          close();
          if (selectionMode) onToggleMultiSelect?.(thread);
          else selectThread();
        }}
        style={cardStyle}
      >
        {sidebarPane ? (
          selectableCardContent
        ) : (
          <View>
            <View className={cn(THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME, grouped && "px-4")}>
              {selectableCardContent}
            </View>
            {THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
              <View className="h-px bg-separator" style={{ marginLeft: grouped ? 16 : 20 }} />
            ) : null}
          </View>
        )}
      </RowPressable>
    ) : (
      <RowPressable
        key={`${thread.environmentId}:${thread.id}`}
        interactionClassName={rowAppearance.interactionClassName}
        interactionOpacity={rowAppearance.interactionOpacity}
        accessibilityHint={
          selectionMode ? selectionHint : props.preview ? undefined : swipeAccessibilityHint
        }
        accessibilityLabel={rowAccessibilityLabel}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={selectionMode ? { checked: multiSelected } : { selected }}
        accessibilityActions={selectionMode ? undefined : slimAccessibilityActions}
        onAccessibilityAction={
          selectionMode
            ? undefined
            : (event) => {
                if (event.nativeEvent.actionName === "openIssues") handleOpenIssues();
                if (event.nativeEvent.actionName === "dismissWoke") handleAcknowledgeWoke();
                if (event.nativeEvent.actionName === "hostPressure" && hostPressure) {
                  showThreadHostPressureNote(hostPressure);
                }
              }
        }
        className={rowBackgroundClassName}
        onPress={() => {
          close();
          if (selectionMode) onToggleMultiSelect?.(thread);
          else selectThread();
        }}
        style={slimStyle}
      >
        <View
          style={syncDimmed ? SYNC_DIMMED_STYLE : undefined}
          className={cn(
            inFolder
              ? cn(
                  "min-h-[38px] justify-center py-1.5",
                  sidebarPane
                    ? THREAD_LIST_V2_SIDEBAR_FOLDER_ROW_CONTENT_CLASS_NAME
                    : THREAD_LIST_V2_FOLDER_ROW_CONTENT_CLASS_NAME,
                )
              : cn(
                  THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME,
                  "min-h-[44px] justify-center",
                  sidebarPane && "px-3",
                  grouped && "px-4",
                ),
          )}
        >
          <View className="flex-row items-center gap-2">
            {selectionCheckbox}
            {unreadDot}
            <Text
              className={cn(
                "min-w-0 flex-1 text-base",
                showsDone ? "font-t3-semibold" : "font-t3-medium",
                selected
                  ? selectedThreadRowColors.foregroundClassName
                  : rowAppearance.foregroundClassName,
                (isRegeneratingTitle || (inFolder && fadeCard)) && "opacity-55",
              )}
              numberOfLines={1}
            >
              {thread.title}
            </Text>
            {pinnedRow ? (
              <SymbolView
                name="pin"
                size={11}
                tintColorClassName={
                  selected
                    ? selectedThreadRowColors.mutedIconTintClassName
                    : rowAppearance.mutedIconTintClassName
                }
                type="monochrome"
              />
            ) : null}
            {hostPressure ? (
              <ThreadHostPressureIcon
                note={hostPressure}
                tintColorClassName={
                  selected ? selectedThreadRowColors.iconTintClassName : "accent-warning-foreground"
                }
              />
            ) : null}
            {showsSlimIssues
              ? threadRowItemNode({ id: "issues", form: null, key: "issues" }, rowItemContent)
              : null}
            {inFolder && statusNode ? (
              fadeCard ? (
                <View className="opacity-55">{statusNode}</View>
              ) : (
                statusNode
              )
            ) : (
              slimTrailing
            )}
          </View>
          {slimLine || slimLead ? (
            // Takes the provider line's place.
            <View className="mt-0.5">
              <ThreadRowStatusLine
                lead={slimLead}
                text={slimLine}
                textClassName={
                  selected
                    ? selectedThreadRowColors.mutedForegroundClassName
                    : rowAppearance.mutedForegroundClassName
                }
                numberOfLines={1}
                lineHeight={summaryLineHeight}
              />
            </View>
          ) : providerNameLabel ? (
            <Text
              className={cn(
                "text-sm",
                selected
                  ? selectedThreadRowColors.mutedForegroundClassName
                  : rowAppearance.mutedForegroundClassName,
              )}
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {providerNameLabel}
            </Text>
          ) : null}
          {projectLine ? projectFooter : null}
          {props.searchMatch ? (
            <ThreadSearchMatchExcerpt
              sidebar={sidebarPane}
              match={props.searchMatch}
              query={props.searchQuery ?? ""}
              selected={selected}
            />
          ) : null}
        </View>
        {!sidebarPane && THREAD_LIST_V2_ROW_DIVIDERS && props.showTrailingDivider !== false ? (
          // A sub-point hairline at the row's edge rounds away; one point always draws.
          <View
            pointerEvents="none"
            className={cn(
              "absolute right-0 bottom-0 h-px bg-separator",
              grouped ? "left-4" : "left-5",
            )}
          />
        ) : null}
      </RowPressable>
    );

  if (props.preview || selectionMode || !canSwipe)
    return <View style={swipeContainerStyle}>{rowContent(() => {})}</View>;

  return (
    <View collapsable={false}>
      {customSnoozeOpen && (
        <CustomSnoozeSheet onClose={() => setCustomSnoozeOpen(false)} onSnooze={handleSnooze} />
      )}
      <ThreadSwipeable
        dormant={dormant}
        threadKey={`${thread.environmentId}:${thread.id}`}
        backgroundColor={
          rowTint ?? (grouped ? theme["--color-grouped-card"] : rowAppearance.swipeBackgroundColor)
        }
        compactActions={variant !== "card"}
        containerStyle={swipeContainerStyle}
        enableTrackpadSwipe
        fullSwipeAction="primary"
        fullSwipeWidth={props.fullSwipeWidth ?? windowWidth - 32}
        listAnimatesLayout
        onDelete={handleDelete}
        onSwipeableClose={props.onSwipeableClose}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        primaryAction={primaryAction}
        secondaryAction={secondaryAction}
        resetKey={`${thread.environmentId}:${thread.id}:${variant}:${snoozedRow}:${thread.settledAt}:${thread.unsettledAt}:${thread.snoozedUntil}:${thread.pinnedAt}`}
        simultaneousWith={props.simultaneousSwipeGesture}
        threadTitle={thread.title}
      >
        {(close) => (
          <Menu
            accessibilityLabel={rowAccessibilityLabel}
            actions={
              triageOnly
                ? menuActions.filter((action) => TRIAGE_MENU_ACTION_IDS.has(action.id ?? ""))
                : menuActions
            }
            onPressAction={handleMenuAction}
            shouldOpenOnLongPress
          >
            {rowContent(close)}
          </Menu>
        )}
      </ThreadSwipeable>
    </View>
  );
});

export type ThreadRowMetrics = ReturnType<typeof useThreadRowMetrics>;

export function useThreadRowMetrics() {
  const { fontScale } = useWindowDimensions();
  const titleTypography = useScaledTextRole("body");
  const metadataTypography = useScaledTextRole("label");
  // Android's nonlinear system text scaling can differ from the fontScale estimate.
  const [androidTitleLineHeight, setTitleLineHeight] = useState(
    titleTypography.lineHeight * fontScale,
  );
  const titleLineHeight =
    Platform.OS === "android" ? androidTitleLineHeight : titleTypography.lineHeight * fontScale;
  return {
    titleLineHeight,
    metadataLineHeight: metadataTypography.lineHeight * fontScale,
    projectIconSize: titleTypography.fontSize * 1.25 * fontScale,
    machineIconSize: metadataTypography.fontSize * fontScale,
    onTitleTextLayout:
      Platform.OS === "android"
        ? ({ nativeEvent }: TextLayoutEvent) => {
            const firstLine = nativeEvent.lines[0];
            if (firstLine && Math.abs(firstLine.height - titleLineHeight) > 0.5) {
              setTitleLineHeight(firstLine.height);
            }
          }
        : undefined,
  };
}

/** What a thread row shows for each layout item, so the list and the settings preview match. */
export interface ThreadRowItemContent {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly titleClassName: string;
  readonly project:
    | (Pick<
        ComponentProps<typeof ProjectFavicon>,
        "faviconPath" | "projectIcon" | "workspaceRoot"
      > & {
        readonly title: string;
      })
    | null;
  readonly projectIconFallbacks?: ComponentProps<typeof ProjectFavicon>["fallbackProjects"];
  readonly branch: string | null;
  readonly isWorktree?: boolean;
  readonly issues: ReadonlyArray<{ readonly displayKey: string }> | undefined;
  /** Makes the linked issue badge a button; the settings preview leaves it inert. */
  readonly issueAction?: { readonly label: string; readonly onPress: () => void } | null;
  readonly pr: ThreadPrPresentation | null;
  /** Makes the pull request badge a button; the settings preview leaves it inert. */
  readonly pullRequestAction?: { readonly label: string; readonly onPress: () => void } | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine?: EnvironmentMachineKind | undefined;
  readonly agents: {
    readonly instance: ThreadRowProviderInstance;
    readonly iconUrl: string | null | undefined;
    readonly nameLabel: string | null;
    /** Providers the thread was handed off from, oldest first. */
    readonly earlier?: ReadonlyArray<ThreadListProvider>;
  } | null;
  /** Subagents the thread is running. */
  readonly subagents: number;
  readonly timeLabel: string;
  readonly metrics: ThreadRowMetrics;
  readonly tone: {
    readonly text: string;
    readonly icon: string;
    readonly mutedIcon: string;
    readonly time: string;
    readonly providerSurfaceColor: string | undefined;
  };
}

function ThreadWorktreeSymbol(props: {
  readonly size: number;
  readonly tintColorClassName: string;
}) {
  const badgeSize = Math.max(7, Math.round((9 * props.size) / 16));
  return (
    <View style={{ width: props.size, height: props.size }}>
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName={props.tintColorClassName}
        type="monochrome"
      />
      <View
        className="absolute"
        style={{ right: -Math.round(props.size / 6), bottom: -Math.round(props.size / 6) }}
      >
        <SymbolView
          name="arrow.triangle.branch"
          size={badgeSize}
          tintColorClassName={props.tintColorClassName}
          type="monochrome"
        />
      </View>
    </View>
  );
}

/** Null when the thread has nothing to show for the item. */
export function threadRowItemNode(
  token: SidebarRowToken,
  content: ThreadRowItemContent,
  options?: { readonly alignToTitleLine?: boolean },
): ReactNode {
  const { metrics, tone, project, pr, agents } = content;
  switch (token.id) {
    case "title":
      return (
        <Text
          className={content.titleClassName}
          numberOfLines={token.form === "truncate" ? 1 : 2}
          onTextLayout={metrics.onTitleTextLayout}
        >
          {content.title}
        </Text>
      );
    case "projectIcon": {
      if (!project) return null;
      const favicon = (
        <ProjectFavicon
          environmentId={content.environmentId}
          faviconPath={project.faviconPath}
          projectIcon={project.projectIcon}
          size={metrics.projectIconSize}
          projectTitle={project.title}
          workspaceRoot={project.workspaceRoot}
          fallbackProjects={content.projectIconFallbacks ?? []}
        />
      );
      return options?.alignToTitleLine === false ? (
        favicon
      ) : (
        <View className="justify-center" style={{ height: metrics.titleLineHeight }}>
          {favicon}
        </View>
      );
    }
    case "projectName":
      return project ? (
        <Text className={cn("text-xs", tone.text)} numberOfLines={1}>
          {project.title}
        </Text>
      ) : null;
    case "environment":
      return content.environmentLabel ? (
        <View className="min-w-0 flex-row items-center gap-1">
          {content.environmentMachine ? (
            <EnvironmentMachineSymbol
              kind={content.environmentMachine}
              size={metrics.machineIconSize}
              tintColorClassName={tone.icon}
            />
          ) : null}
          {/* Icon only needs an icon: a machine of unknown kind shows its name instead. */}
          {token.form === "compact" && content.environmentMachine ? null : (
            <Text className={cn("shrink text-xs", tone.text)} numberOfLines={1}>
              {content.environmentLabel}
            </Text>
          )}
        </View>
      ) : null;
    case "branch":
      return content.branch ? (
        <View className="min-w-0 flex-row items-center gap-1">
          {content.isWorktree ? (
            <ThreadWorktreeSymbol size={metrics.machineIconSize} tintColorClassName={tone.icon} />
          ) : (
            <SymbolView
              name="arrow.triangle.branch"
              size={metrics.machineIconSize}
              tintColorClassName={tone.icon}
            />
          )}
          {token.form === "compact" ? null : (
            <Text
              className={cn("shrink text-xs", tone.text)}
              ellipsizeMode="middle"
              numberOfLines={1}
            >
              {content.branch}
            </Text>
          )}
        </View>
      ) : null;
    case "issues": {
      if (!content.issues?.[0]) return null;
      const badge = (
        <>
          <SymbolView name="git.issue" size={12} tintColorClassName={tone.icon} />
          <Text className={cn("font-mono text-xs", tone.text)}>
            {content.issues.length === 1
              ? content.issues[0].displayKey.replace(/^#/, "")
              : `+${content.issues.length}`}
          </Text>
        </>
      );
      return content.issueAction ? (
        <Pressable
          className="-m-2.5 flex-row items-center gap-1 p-2.5"
          accessibilityRole="button"
          accessibilityLabel={content.issueAction.label}
          onPress={content.issueAction.onPress}
          onLongPress={() => undefined}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {badge}
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-1">{badge}</View>
      );
    }
    case "pullRequest": {
      if (!pr) return null;
      const badge = (
        <>
          <SymbolView
            name={
              pr.kind === "stack"
                ? PullRequestGlyph.stack
                : pr.state === null
                  ? PullRequestGlyph.pullRequest
                  : pullRequestStatus({ state: pr.state, isDraft: pr.isDraft }).icon
            }
            size={12}
            tintColorClassName={
              pr.state === null || pr.isDraft
                ? tone.mutedIcon
                : pr.state === "open"
                  ? "accent-adaptive-emerald-600-400"
                  : pr.state === "closed"
                    ? "accent-adaptive-rose-600-400"
                    : "accent-adaptive-violet-600-400"
            }
          />
          <Text
            accessibilityLabel={pr.accessibilityLabel}
            className={cn("font-mono text-xs", pr.textClassName)}
          >
            {pr.label}
          </Text>
        </>
      );
      return content.pullRequestAction ? (
        <Pressable
          // Padding cancelled by negative margin grows the touch target into
          // the row padding without moving the badge.
          className="-m-2.5 flex-row items-center gap-1 p-2.5"
          accessibilityRole="button"
          accessibilityLabel={content.pullRequestAction.label}
          onPress={content.pullRequestAction.onPress}
          // Handle long-press so opening the iOS row menu cannot also open the PR on release.
          onLongPress={() => undefined}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {badge}
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-1">{badge}</View>
      );
    }
    case "agents":
      return agents ? (
        <View className="flex-row items-center">
          {agents.earlier?.map((provider) => (
            // Clipped, not covered: the next logo starts 6px in, and a clip holds on any row
            // background, including the hover one.
            <View key={provider.instanceId} className="mr-px w-[5px] overflow-hidden opacity-30">
              <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={12} />
            </View>
          ))}
          <ProviderInstanceIcon
            iconUrl={agents.iconUrl}
            provider={agents.instance.driverKind}
            size={14}
            displayName={agents.instance.displayName}
            accentColor={agents.instance.accentColor}
            showBadge={agents.instance.showBadge}
            surfaceColor={tone.providerSurfaceColor}
          />
          {agents.nameLabel ? (
            <Text
              className={cn("ml-1.5 text-xs", tone.text)}
              ellipsizeMode="middle"
              numberOfLines={1}
              style={{ maxWidth: 140 }}
            >
              {agents.nameLabel}
            </Text>
          ) : null}
        </View>
      ) : null;
    case "subagents":
      return content.subagents > 0 ? (
        <View className="flex-row items-center gap-1">
          <SymbolView name="robot" size={12} tintColorClassName={tone.icon} />
          <Text className={cn("font-mono text-xs", tone.text)}>{content.subagents}</Text>
        </View>
      ) : null;
    case "time":
      return content.timeLabel ? (
        <Text className={cn("text-xs tabular-nums", tone.time)}>{content.timeLabel}</Text>
      ) : null;
    case "spacer":
      return <View className="flex-1" />;
    case "terminals":
      return null;
  }
}

const isTextItem = (token: SidebarRowToken) =>
  token.id === "title" ||
  token.id === "projectName" ||
  ((token.id === "branch" || token.id === "environment") && token.form !== "compact");

const VISIBLE_ROW_LINES = ["top", "middle", "bottom"] as const;

/** The lines of a thread card, laid out as `layout` says. */
export function ThreadRowLines(props: {
  readonly content: ThreadRowItemContent;
  readonly layout: SidebarRowLayout;
  /** A failed run's error, shown on the line under the title. */
  readonly error?: { readonly text: string; readonly className: string } | null;
  /** The run status. It takes the Time item's place, or ends the top line when Time is hidden. */
  readonly status?: ReactNode;
  readonly topTrailing?: ReactNode;
  readonly belowTitle?: ReactNode;
  readonly titleLeading?: ReactNode;
}) {
  const { content, layout } = props;
  const { metrics } = content;
  const status = props.status ?? null;
  const titleLine =
    VISIBLE_ROW_LINES.find((line) => layout[line].some((token) => token.id === "title")) ?? "top";
  const titleLineIndex = VISIBLE_ROW_LINES.indexOf(titleLine);
  const nodes = new Map<SidebarRowToken, ReactNode>();
  const itemNode = (token: SidebarRowToken, onTitleLine: boolean) => {
    if (nodes.has(token)) return nodes.get(token);
    const node =
      token.id === "time" && status !== null
        ? status
        : threadRowItemNode(token, content, { alignToTitleLine: onTitleLine });
    nodes.set(token, node);
    return node;
  };
  // A failed run's error takes the line under the title, as it always has, even when that line
  // would fold. It replaces the line's text items and keeps its badges.
  const errorLine = props.error ? (titleLine === "bottom" ? "middle" : "bottom") : null;
  const resolvedLines = resolveSidebarRowLines({
    lines: layout,
    titleLine,
    keepLines: errorLine ? [...layout.keepLines, errorLine] : layout.keepLines,
    hasContent: (token) => itemNode(token, layout[titleLine].includes(token)) !== null,
  });
  // A line with no items still folds, so the error gets an empty one.
  const lines =
    errorLine && resolvedLines[errorLine] === null
      ? { ...resolvedLines, [errorLine]: [] }
      : resolvedLines;
  // A time that ends the top line sits in the trailing slot. Agents from a folded line join
  // after it, so the slot reads the layout, not the resolved line.
  const slotTime = layout.top.at(-1)?.id === "time" ? layout.top.at(-1) : undefined;
  // A hidden time leaves the status in the trailing slot, so a status is never lost.
  const timeShown = VISIBLE_ROW_LINES.some((line) =>
    layout[line].some((token) => token.id === "time"),
  );
  const trailing = slotTime ? itemNode(slotTime, titleLine === "top") : timeShown ? null : status;
  const showsTopTrailing = trailing !== null || Boolean(props.topTrailing);
  // Lines under the title start where the title text does.
  const titleTextInset = layout[titleLine]
    .slice(
      0,
      layout[titleLine].findIndex((token) => token.id === "title"),
    )
    .some((token) => token.id === "projectIcon" && content.project)
    ? metrics.projectIconSize + 8
    : 0;
  const renderItems = (tokens: ReadonlyArray<SidebarRowToken>, onTitleLine: boolean) =>
    tokens.map((token) => {
      const node = itemNode(token, onTitleLine);
      if (node === null) return null;
      const grows =
        token.id === "spacer" ||
        (token.id === "title" && !tokens.some((other) => other.id === "spacer"));
      const item = (
        <View
          key={token.key}
          className={cn(
            token.id === "title" ? "min-w-12" : "min-w-0",
            grows ? "flex-1" : isTextItem(token) ? "shrink" : "shrink-0",
          )}
        >
          {node}
        </View>
      );
      return token.id === "title" && props.titleLeading ? (
        <Fragment key={token.key}>
          {props.titleLeading}
          {item}
        </Fragment>
      ) : (
        item
      );
    });
  const visibleLines = VISIBLE_ROW_LINES.filter((line) => lines[line] !== null);
  return (
    <>
      {visibleLines.map((line, visibleIndex) => {
        const tokens = lines[line]!;
        const isTitleLine = line === titleLine;
        const lineIndex = VISIBLE_ROW_LINES.indexOf(line);
        const shown =
          line === "top" && slotTime ? tokens.filter((token) => token !== slotTime) : tokens;
        return (
          <View key={line}>
            <View
              className={cn(
                "flex-row gap-2",
                visibleIndex > 0 && "mt-1",
                isTitleLine ? "items-start" : "items-center",
              )}
              style={{
                // A kept line holds its height even when it has nothing to show.
                minHeight: isTitleLine ? metrics.titleLineHeight : metrics.metadataLineHeight,
                paddingLeft: lineIndex > titleLineIndex ? titleTextInset : 0,
              }}
            >
              {line === errorLine && props.error ? (
                <>
                  <Text className={cn("flex-1 text-xs", props.error.className)} numberOfLines={1}>
                    {props.error.text}
                  </Text>
                  {renderItems(
                    shown.filter((token) => !isTextItem(token) && token.id !== "spacer"),
                    isTitleLine,
                  )}
                </>
              ) : (
                renderItems(shown, isTitleLine)
              )}
              {line === "top" && showsTopTrailing ? (
                <View
                  className="ml-auto flex-row items-center gap-1.5"
                  style={{
                    minHeight: isTitleLine ? metrics.titleLineHeight : metrics.metadataLineHeight,
                  }}
                >
                  {props.topTrailing}
                  {trailing}
                </View>
              ) : null}
            </View>
            {isTitleLine && props.belowTitle ? (
              <View className="mt-1" style={{ paddingLeft: titleTextInset }}>
                {props.belowTitle}
              </View>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
