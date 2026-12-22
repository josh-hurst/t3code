import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import { useConnectedEnvironmentIds } from "../../state/environments";

export function ConversationLink({
  via,
  environmentId,
  id,
  title,
  children,
  className,
}: {
  readonly via: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  readonly children: ReactNode;
  readonly className: string;
}) {
  const connected = useConnectedEnvironmentIds();
  if (via !== environmentId && !connected.includes(environmentId))
    return (
      <Link
        to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
        params={linkedThreadRouteParams({ viaEnvironmentId: via, environmentId, threadId: id })}
        className={className}
        title={title}
      >
        {children}
      </Link>
    );
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId, threadId: id }}
      className={className}
      title={title}
    >
      {children}
    </Link>
  );
}
