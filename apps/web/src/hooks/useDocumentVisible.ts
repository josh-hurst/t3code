import { useSyncExternalStore } from "react";

function subscribe(onStoreChange: () => void): () => void {
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

const readVisible = () => document.visibilityState !== "hidden";
const readServerVisible = () => true;

/** False while the tab is in the background, so a poll that nobody is looking at can stop. */
export function useDocumentVisible(): boolean {
  return useSyncExternalStore(subscribe, readVisible, readServerVisible);
}
