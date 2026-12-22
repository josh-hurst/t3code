import { useGT } from "gt-react";
import { BellDotIcon, SearchIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
  useState,
} from "react";
import { useStore } from "zustand";

import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { SidebarInput, SidebarMenuButton } from "../ui/sidebar";
import { SidebarBrand } from "./SidebarBrand";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { textDirection } from "~/textDirection";
import {
  activeSearchResultIndex,
  searchResultElementId,
  type SearchHighlight,
} from "./SidebarSearchResults";

export interface SidebarThreadHeaderProps {
  hasProjects: boolean;
  projectScope: ReactNode;
  newThread: ReactNode;
  // Threads that need you in projects the current scope leaves out.
  needsYouElsewhere: number;
  // The new layout names the projects the list is scoped to on a row of its own; null otherwise.
  focusedProjects: string | null;
  onShowAllProjects: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  onSearchFocus: () => void;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  // While a query is typed, the header's buttons step aside so the query is not clipped.
  queryTakesRow: boolean;
  searchResultKeys: ReadonlyArray<string>;
  searchHighlight: SearchHighlight;
  onClearSearch: () => void;
}

export function SidebarThreadHeader({
  hasProjects,
  projectScope,
  newThread,
  needsYouElsewhere,
  focusedProjects,
  onShowAllProjects,
  searchInputRef,
  searchQuery,
  onSearchQueryChange,
  onSearchFocus,
  onSearchKeyDown,
  isSearching,
  queryTakesRow,
  searchResultKeys,
  searchHighlight,
  onClearSearch,
}: SidebarThreadHeaderProps) {
  const gt = useGT();
  const [searchFocused, setSearchFocused] = useState(false);
  // Search rests as an icon beside the wordmark and takes the row once it is in use.
  const searchOpen = isSearching || searchFocused;

  return (
    // New thread stands apart: the gap above it matches the group's own padding below it.
    <div className="flex flex-col gap-(--sidebar-content-inset)">
      <div className="flex h-8 items-center gap-1 pe-1.5">
        {searchOpen ? null : <SidebarBrand className="flex-1" />}
        {/* A label, so a click on the collapsed icon focuses the field and opens it. */}
        <label
          className={cn(
            "flex h-7 min-w-0 items-center rounded-md text-sm font-medium text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-within:bg-sidebar-row-hover focus-within:text-sidebar-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring/70",
            searchOpen ? "flex-1 gap-2 px-2" : "w-7 shrink-0 cursor-pointer justify-center",
          )}
          // Pressing the icon or padding would blur the field first, closing the row mid-click.
          onMouseDown={(event) => {
            if (event.target === searchInputRef.current) return;
            event.preventDefault();
            searchInputRef.current?.focus();
          }}
          onFocus={() => setSearchFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSearchFocused(false);
          }}
        >
          <SearchIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
          <SidebarSearchInput
            inputRef={searchInputRef}
            query={searchQuery}
            onQueryChange={onSearchQueryChange}
            onFocus={onSearchFocus}
            onKeyDown={onSearchKeyDown}
            isSearching={isSearching}
            resultKeys={searchResultKeys}
            highlight={searchHighlight}
            className={cn("min-w-0", searchOpen ? "flex-1" : "w-0 flex-none overflow-hidden")}
          />
          {isSearching ? (
            <Button
              type="button"
              size="icon-micro"
              variant="ghost-muted"
              className="shrink-0"
              aria-label={gt`Clear thread search`}
              onClick={() => {
                onClearSearch();
                searchInputRef.current?.focus();
              }}
            >
              <XIcon className="size-3" />
            </Button>
          ) : null}
        </label>
        {hasProjects ? (
          <div className={cn("flex shrink-0 items-center gap-1", queryTakesRow && "hidden")}>
            {needsYouElsewhere > 0 && focusedProjects === null ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                title="Show all projects"
                onClick={onShowAllProjects}
              >
                {needsYouElsewhere} elsewhere
              </Button>
            ) : null}
            {projectScope}
          </div>
        ) : null}
      </div>
      {newThread}
      {focusedProjects !== null ? (
        <SidebarFocusStrip
          projects={focusedProjects}
          needsYouElsewhere={needsYouElsewhere}
          onShowAllProjects={onShowAllProjects}
        />
      ) : null}
    </div>
  );
}

function SidebarFocusStrip(props: {
  projects: string;
  needsYouElsewhere: number;
  onShowAllProjects: () => void;
}) {
  const elsewhereLabel = `${props.needsYouElsewhere} ${props.needsYouElsewhere === 1 ? "thread needs" : "threads need"} you in other projects. Show all projects`;
  return (
    <div className="flex h-7 min-w-0 items-center gap-0.5 ps-2 pe-1 text-xs text-sidebar-muted-foreground">
      <span className="min-w-0 truncate">
        Only <span className="font-medium text-sidebar-foreground">{props.projects}</span>
      </span>
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="icon-micro"
            variant="ghost-muted"
            className="shrink-0"
            aria-label="Show all projects"
            onClick={props.onShowAllProjects}
          />
        }
        label="Show all projects"
      >
        <XIcon />
      </SharedTooltipTrigger>
      <span className="flex-1" />
      {props.needsYouElsewhere > 0 ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              aria-label={elsewhereLabel}
              onClick={props.onShowAllProjects}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-0.5 font-medium text-primary hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
          label={elsewhereLabel}
        >
          {/* The Needs you bell and colour say what the count is. */}
          <BellDotIcon aria-hidden className="size-3.5" />
          {props.needsYouElsewhere} elsewhere
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

/** The part of the header that follows the highlighted result. */
function SidebarSearchInput({
  inputRef,
  ...props
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (value: string) => void;
  onFocus: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  isSearching: boolean;
  resultKeys: ReadonlyArray<string>;
  highlight: SearchHighlight;
  className: string;
}) {
  const gt = useGT();
  const activeIndex = useStore(props.highlight, ({ key }) =>
    activeSearchResultIndex(props.resultKeys, key, !props.isSearching),
  );
  const resultsVisible = props.resultKeys.length > 0;
  return (
    <SidebarInput
      ref={inputRef}
      nativeInput
      type="search"
      dir={textDirection(props.query) ?? "auto"}
      value={props.query}
      onChange={(event) => props.onQueryChange(event.currentTarget.value)}
      onFocus={props.onFocus}
      onKeyDown={props.onKeyDown}
      placeholder={gt({ context: "search field placeholder" })`Search`}
      aria-label={gt`Search threads`}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={resultsVisible}
      aria-controls={resultsVisible ? "sidebar-thread-search-results" : undefined}
      aria-activedescendant={
        resultsVisible && activeIndex >= 0 ? searchResultElementId(activeIndex) : undefined
      }
      className={props.className}
    />
  );
}

export function SidebarHeaderIconButton({
  label,
  tooltip = label,
  className,
  children,
  ...rest
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string | undefined;
  children?: ReactNode;
} & Omit<
  ComponentProps<typeof SidebarMenuButton>,
  "children" | "className" | "tooltip" | "isActive" | "aria-label"
>) {
  return (
    <SharedTooltipTrigger
      render={
        <SidebarMenuButton
          size="icon"
          type="button"
          aria-label={label}
          {...rest}
          className={cn("relative size-7 shrink-0", className)}
        />
      }
      label={tooltip}
    >
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden"
      />
    </SharedTooltipTrigger>
  );
}
