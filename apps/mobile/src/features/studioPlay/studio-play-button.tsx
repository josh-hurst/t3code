import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";

export function StudioPlayButton(props: { readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Play in Roblox Studio`}
      accessibilityHint={gt`Starts a playtest on your Mac and streams it here`}
      onPress={props.onPress}
      className="size-11 shrink-0 items-center justify-center rounded-full active:bg-subtle"
    >
      <SymbolView
        name="gamecontroller"
        size={20}
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );
}
