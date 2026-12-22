import { MOBILE_SHAPE } from "../../lib/designTokens";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useEffect,
  type ReactNode,
} from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";

import { AppText as Text } from "./AppText";

const IOS = Platform.OS === "ios";

export const LIST_SECTION_RADIUS = IOS ? MOBILE_SHAPE.group.ios : MOBILE_SHAPE.group.android;

/** Set inside an iOS grouped section, where each row draws the hairline above itself. */
export const ListSectionSeparatorContext = createContext(false);

export function ListSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  /** Explains the section, or why its rows are locked. */
  readonly footer?: string;
  /** What is wrong with the section's values, above the footer and read out when it appears. */
  readonly problem?: string | undefined;
  /** Draws a hairline between rows, for forms. */
  readonly separated?: boolean;
}) {
  return (
    <View className={IOS ? "gap-1.5" : "gap-2"}>
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2 px-4">
            {props.titleIcon}
            {IOS ? (
              <Text textRole="label" className="shrink uppercase text-foreground-muted">
                {props.title}
              </Text>
            ) : (
              <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
                {props.title}
              </Text>
            )}
          </View>
          {props.trailing}
        </View>
      ) : null}
      <View
        className="overflow-hidden border-continuous bg-grouped-card"
        style={{ borderRadius: LIST_SECTION_RADIUS }}
      >
        {props.separated ? (
          Children.toArray(props.children).map((row, index) => (
            <Fragment key={isValidElement(row) ? row.key : index}>
              {index > 0 ? (
                <View
                  className={IOS ? "ml-4 bg-separator" : "ml-4 bg-border-subtle"}
                  style={{ height: StyleSheet.hairlineWidth }}
                />
              ) : null}
              {row}
            </Fragment>
          ))
        ) : IOS ? (
          // Pulls the first row's separator under the clipped top edge.
          <View style={{ marginTop: -StyleSheet.hairlineWidth }}>
            <ListSectionSeparatorContext value={true}>{props.children}</ListSectionSeparatorContext>
          </View>
        ) : (
          props.children
        )}
      </View>
      {props.problem ? <SectionProblem message={props.problem} /> : null}
      {props.footer ? (
        <Text textRole={IOS ? "label" : "footnote"} className="px-4 text-foreground-muted">
          {props.footer}
        </Text>
      ) : null}
    </View>
  );
}

function SectionProblem(props: { readonly message: string }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);
  return (
    <Text
      textRole="footnote"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="px-4 text-danger-foreground"
    >
      {props.message}
    </Text>
  );
}
