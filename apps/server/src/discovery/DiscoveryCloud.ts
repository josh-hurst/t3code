import type { DiscoveryCloud as Cloud } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";

const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      type: Schema.String,
      lifecycle: Schema.NullOr(Schema.String),
      launchedAt: Schema.String,
      tags: Schema.NullOr(
        Schema.Array(Schema.Struct({ Key: Schema.String, Value: Schema.String })),
      ),
    }),
  ),
);
const decodeListed = Schema.decodeUnknownEffect(Listed);

const LIST_ARGS = [
  "ec2",
  "describe-instances",
  "--filters",
  "Name=instance-state-name,Values=pending,running",
  "--query",
  "Reservations[].Instances[].{id:InstanceId,type:InstanceType,lifecycle:InstanceLifecycle,launchedAt:LaunchTime,tags:Tags}",
  "--output",
  "json",
  "--no-cli-pager",
  "--cli-connect-timeout",
  "5",
  "--cli-read-timeout",
  "10",
];

const UNAVAILABLE: Cloud = { available: false, machines: [] };

/**
 * What the cloud account says is running, so a machine an agent launched and never recorded, or
 * recorded as stopped and left on, still shows. It only ever lists: nothing here changes a machine.
 */
export class DiscoveryCloud extends Context.Service<
  DiscoveryCloud,
  {
    /** Machines running in the AWS command line's own region and account. */
    readonly read: Effect.Effect<Cloud>;
  }
>()("t3/discovery/DiscoveryCloud") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;

  const aws = (args: ReadonlyArray<string>) =>
    runner
      .run({ command: "aws", args, timeout: Duration.seconds(20), maxOutputBytes: 1_048_576 })
      .pipe(
        Effect.flatMap((result) =>
          result.code === 0 ? Effect.succeed(result.stdout) : Effect.fail(result.stderr),
        ),
      );

  const fromEnvironment = environment.AWS_REGION ?? environment.AWS_DEFAULT_REGION;
  const region: Effect.Effect<string | undefined> =
    fromEnvironment !== undefined
      ? Effect.succeed(fromEnvironment)
      : aws(["configure", "get", "region"]).pipe(
          Effect.map((output) => output.trim() || undefined),
          Effect.orElseSucceed(() => undefined),
        );

  const list = Effect.gen(function* () {
    const [listed, readRegion] = yield* Effect.all(
      [aws(LIST_ARGS).pipe(Effect.flatMap(decodeListed)), region],
      { concurrency: 2 },
    );
    return {
      available: true,
      ...(readRegion === undefined ? {} : { region: readRegion }),
      machines: listed
        .map((machine) => {
          const tag = (key: string) => machine.tags?.find((entry) => entry.Key === key)?.Value;
          const label = tag("Project") ?? tag("Name");
          return {
            id: machine.id,
            type: machine.type,
            spot: machine.lifecycle === "spot",
            launchedAt: machine.launchedAt,
            ...(label === undefined ? {} : { label }),
          };
        })
        .toSorted((left, right) => left.launchedAt.localeCompare(right.launchedAt)),
    } satisfies Cloud;
  }).pipe(Effect.withSpan("DiscoveryCloud.list"));

  // The board asks every minute while it is open. A machine with no AWS command line or no
  // credentials is asked far less often, since each ask starts a process that fails the same way.
  const cached = yield* list.pipe(
    Effect.cachedWithTTL((exit) =>
      Exit.isSuccess(exit) ? Duration.minutes(1) : Duration.minutes(5),
    ),
  );

  return DiscoveryCloud.of({
    read: cached.pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("discovery.cloud.unavailable", { cause }).pipe(Effect.as(UNAVAILABLE)),
      ),
    ),
  });
});

export const layer = Layer.effect(DiscoveryCloud, make).pipe(Layer.provide(ProcessRunner.layer));
