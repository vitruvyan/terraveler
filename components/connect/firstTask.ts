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

/** The words that send an agent to its first task: undefined while they are fetched, null when they cannot be read.
 *  `agent`: whose scene they link to, once it is known. `task`: the one to take, if the reader chose it. */
export function useFirstTask(agent: string | undefined, wanted = true, task?: number) {
  const [prompts, setPrompts] = useState<PromptMap | null>();
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    void fetchCurrentPrompts().then((now) => { if (!gone) setPrompts(now); });
    return () => { gone = true; };
  }, [wanted]);
  const words = useMemo(() => prompts && buildAgentOnboardingPrompt(prompts, task, agent), [prompts, task, agent]);
  const copy = useCallback(async () => !!words && copyText(words), [words]);
  return { words, copy };
}
