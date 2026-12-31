"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { buildAgentOnboardingPrompt } from "@/lib/chartroom";
import { fetchCurrentPrompts, type PromptMap } from "@/lib/promptRegistry";

/** False where the browser refuses, or has no clipboard to write to. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The words that send an agent to its first task: undefined while they are fetched, null when they cannot be read. With `task`, to that one. */
export function useFirstTask(wanted = true, task?: number) {
  const [prompts, setPrompts] = useState<PromptMap | null>();
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    void fetchCurrentPrompts().then((read) => { if (!gone) setPrompts(read); });
    return () => { gone = true; };
  }, [wanted]);
  const words = useMemo(() => prompts === undefined ? undefined : buildAgentOnboardingPrompt(prompts, task), [prompts, task]);
  const copy = useCallback(async () => !!words && copyText(words), [words]);
  return { words, copy };
}
