import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { resolveThreadAlertKinds } from "@t3tools/client-runtime/state/thread-alert-kinds";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import { getMessages, msg } from "gt-react";

import { getClientSettings } from "../../hooks/useSettings";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { type DiscoveryBoardRef, discoveryBoardRefsAtom } from "../../state/discovery";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../../threadNotifications";
import { toastManager } from "../ui/toast";
import { isUnchecked, newsTitle } from "./discoveryBoard.logic";
import { MomentIcon, momentText } from "./DiscoveryHeat";

const keyOf = (environmentId: EnvironmentId, projectId: ProjectId) =>
  `${environmentId}\n${projectId}`;

/**
 * Tells the owner about a big moment in their research wherever they are in the app, or through
 * the system when they are elsewhere. What was there when the app started is on the sidebar.
 */
export function startDiscoveryAnnouncements(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const told = new Map<string, number>();

  const tell = (
    { environmentId, projectId, leadThreadId }: DiscoveryBoardRef,
    news: NonNullable<DiscoveryBoardRef["latest"]>,
    m: MessageResolver,
  ) => {
    const { pathname, search } = router.state.location;
    const { env, project } = search as { readonly env?: string; readonly project?: string };
    const chat = (router.state.matches.at(-1)?.params ?? {}) as {
      readonly environmentId?: string;
      readonly threadId?: string;
    };
    const onScreen = document.visibilityState === "visible" && document.hasFocus();
    // The board and the chats it is told in show it themselves.
    const showsIt =
      pathname === "/discovery"
        ? env === undefined || (env === environmentId && project === projectId)
        : (chat.environmentId === environmentId && chat.threadId === leadThreadId) ||
          (chat.environmentId === (news.environmentId ?? environmentId) &&
            chat.threadId === news.threadId);
    if (onScreen && showsIt) return;
    const { notificationMode, inAppNotificationsEnabled, notificationsOnlyWhenNeeded } =
      getClientSettings();
    const mode = resolveThreadAlertKinds(notificationsOnlyWhenNeeded).notifyOnCompletion
      ? notificationMode
      : "off";
    const title = isUnchecked(news)
      ? `${m(newsTitle(news))} · ${m(msg("not checked yet"))}`
      : m(newsTitle(news));
    const show = () =>
      void router.navigate({
        to: "/discovery",
        search: { env: environmentId, project: projectId, idea: news.ideaId },
      });
    if (hasNotificationSound(mode)) {
      void playNotificationSound("completion", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    if (onScreen) {
      if (!inAppNotificationsEnabled) return;
      const open = () => {
        toastManager.close(toastId);
        show();
      };
      const toastId = toastManager.add({
        type: news.heat === 0 ? "warning" : "success",
        title,
        description: news.say,
        data: {
          hideCopyButton: true,
          onClick: open,
          leadingIcon: (
            <MomentIcon
              kind={news.kind}
              momentum={news.momentum}
              className={cn("size-4", momentText(news))}
            />
          ),
        },
        actionProps: { children: m(msg("See it")), onClick: open },
      });
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    try {
      const notification = new Notification(title, {
        body: news.say,
        tag: `discovery:${news.id}`,
        silent: true,
      });
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        show();
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  return registry.subscribe(
    discoveryBoardRefsAtom,
    (boards) => {
      for (const board of boards) {
        const key = keyOf(board.environmentId, board.projectId);
        const { latest } = board;
        const at = latest ? Date.parse(latest.at) : 0;
        const before = told.get(key);
        told.set(key, Math.max(at, before ?? 0));
        if (before === undefined || latest === undefined || at <= before) continue;
        void getMessages().then((m) => tell(board, latest, m));
      }
    },
    { immediate: true },
  );
}
