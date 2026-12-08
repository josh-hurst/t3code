import { useGT } from "gt-react-native";
import { createContext, useContext, useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import ImageViewing from "react-native-image-viewing";
import { SafeAreaView } from "react-native-safe-area-context";

import { nativeSvgPreviewUri } from "../../lib/svgDataUrl";
import { useMediaActions } from "../../state/mediaActions";
import { MediaPreviewHeader } from "../MediaPreviewHeader";
import type { FilePreviewImages, FilePreviewViewerProps } from "./FilePreviewModal.types";

type ImageGalleryPreviewProps = Pick<FilePreviewViewerProps, "onAttachFile"> & {
  readonly source: FilePreviewImages;
  readonly onRequestClose: () => void;
};

const ImageGalleryPreviewContext = createContext<
  (ImageGalleryPreviewProps & { readonly getSaveImageSignal: () => AbortSignal }) | null
>(null);

// Keyed by page so swiping away clears the busy state and aborts pending share preparation.
function ImageGalleryPreviewHeader(header: { readonly imageIndex: number }) {
  return <ImageGalleryPageHeader key={header.imageIndex} imageIndex={header.imageIndex} />;
}

function ImageGalleryPageHeader(header: { readonly imageIndex: number }) {
  const props = useContext(ImageGalleryPreviewContext)!;
  const source = props.source.images[header.imageIndex];
  const gt = useGT();
  const mediaActions = useMediaActions(source?.actionsSource, props.onRequestClose, {
    getSaveImageSignal: props.getSaveImageSignal,
    onAttachFile: props.onAttachFile,
  });
  return (
    <View className="bg-black/70">
      {/* Measures itself: the screen underneath reports insets that include its own header. */}
      <SafeAreaView edges={["top"]}>
        <MediaPreviewHeader
          title={source?.name ?? gt`Image`}
          media={mediaActions}
          closeAccessibilityLabel={gt`Close image`}
          onClose={props.onRequestClose}
        />
      </SafeAreaView>
    </View>
  );
}

/** Pages through a gallery full screen. Quick Look's swipe-down dismissal is broken on iOS 27. */
export function ImageGalleryPreview(props: ImageGalleryPreviewProps) {
  const { source } = props;
  const saveController = useRef<AbortController | null>(null);
  const getSaveImageSignal = () => {
    if (saveController.current === null) {
      saveController.current = new AbortController();
    }
    return saveController.current.signal;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves survive a page change but stop when the gallery unmounts
  useEffect(
    () => () => {
      saveController.current?.abort();
      saveController.current = null;
    },
    [],
  );
  const viewer = (
    <ImageViewing
      images={source.images.map(({ uri }) => (uri ? { uri: nativeSvgPreviewUri(uri) } : {}))}
      keyExtractor={(_, index) => source.images[index]?.uri ?? `pending:${index}`}
      // Stays fixed: react-native-image-viewing remounts the Modal and replays its fade when it changes.
      imageIndex={source.selectedIndex}
      visible
      presentationStyle="fullScreen"
      onRequestClose={props.onRequestClose}
      // On Android the swipe responder swallows pinch-to-zoom.
      swipeToCloseEnabled={Platform.OS === "ios"}
      doubleTapToZoomEnabled
      {...(source.images[source.selectedIndex]?.actionsSource
        ? { HeaderComponent: ImageGalleryPreviewHeader }
        : {})}
    />
  );
  return (
    <ImageGalleryPreviewContext value={{ ...props, getSaveImageSignal }}>
      {viewer}
    </ImageGalleryPreviewContext>
  );
}
